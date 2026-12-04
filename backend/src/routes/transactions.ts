import express from 'express';
import { AppDataSource } from '../config/data-source';
import { Transaction, TransactionStatus, TransactionType } from '../models/Transaction';
import { User } from '../models/User';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth';

const router = express.Router();

router.use(requireAuth);

// GET /api/transactions/history (Confirmed transactions sorted by date)
router.get('/history', async (req: AuthenticatedRequest, res) => {
    const requestedUserId = req.query.userId as string | undefined;
    if (requestedUserId && requestedUserId !== req.userId) {
        return res.status(403).json({ error: "Forbidden" });
    }

    try {
        const transactionRepo = AppDataSource.getRepository(Transaction);
        const transactions = await transactionRepo.find({
            where: {
                userId: req.userId!,
                status: TransactionStatus.CONFIRMED
            },
            order: { transactionDate: 'DESC' },
            take: 50 // Limit to last 50
        });

        res.json(transactions);
    } catch (error) {
        console.error("Error fetching transaction history:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// GET /api/transactions/pending
router.get('/pending', async (req: AuthenticatedRequest, res) => {
    const requestedUserId = req.query.userId as string | undefined;
    if (requestedUserId && requestedUserId !== req.userId) {
        return res.status(403).json({ error: "Forbidden" });
    }

    try {
        const repo = AppDataSource.getRepository(Transaction);
        const transactions = await repo.find({
            where: {
                userId: req.userId!,
                status: TransactionStatus.PENDING
            },
            order: { transactionDate: 'DESC' }
        });
        res.json(transactions);
    } catch (error) {
        console.error("Error fetching pending transactions:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// POST /api/transactions/:id/confirm
router.post('/:id/confirm', async (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { amount, description, category } = req.body; // Allow editing details

    try {
        const transactionRepo = AppDataSource.getRepository(Transaction);

        // Enforce ownership on lookup
        let transaction = await transactionRepo.findOne({
            where: { id, userId: req.userId! },
            relations: ["user"]
        });

        if (!transaction) {
            return res.status(404).json({ error: "Transaction not found" });
        }

        if (transaction.status === TransactionStatus.CONFIRMED) {
            return res.status(400).json({ error: "Transaction already confirmed" });
        }

        // Update fields if provided
        if (amount) transaction.amount = parseFloat(amount);
        if (description) transaction.description = description;

        transaction.status = TransactionStatus.CONFIRMED;

        // Ensure user is loaded
        if (!transaction.user) {
            return res.status(500).json({ error: "Transaction User not found or not loaded" });
        }

        await AppDataSource.transaction(async (manager) => {
            await manager.save(transaction);

            // Update User Balance
            // Note: If txn is CREDIT, add. If DEBIT, subtract.
            const user = transaction!.user;
            const txnAmount = Number(transaction!.amount);

            if (transaction!.type === "CREDIT") {
                user.totalBalance = Number(user.totalBalance) + txnAmount;
            } else {
                user.totalBalance = Number(user.totalBalance) - txnAmount;
            }

            await manager.save(user);
        });

        res.json(transaction);

    } catch (error) {
        console.error("Error confirming transaction:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// POST /api/transactions (Manual Entry)
router.post('/', async (req: AuthenticatedRequest, res) => {
    const { amount, description, type, transactionDate, userId: bodyUserId } = req.body;

    if (bodyUserId && bodyUserId !== req.userId) {
        return res.status(403).json({ error: "Forbidden" });
    }

    if (!amount || !type) {
        return res.status(400).json({ error: "Missing required fields" });
    }

    const userId = req.userId!;

    try {
        const transactionRepo = AppDataSource.getRepository(Transaction);
        const userRepo = AppDataSource.getRepository(User);

        const user = await userRepo.findOneBy({ id: userId });
        if (!user) return res.status(404).json({ error: "User not found" });

        const transaction = new Transaction();
        transaction.userId = userId;
        transaction.amount = parseFloat(amount.toString());
        transaction.description = description || "Manual Entry";
        transaction.type = type as TransactionType;
        transaction.status = TransactionStatus.CONFIRMED;
        transaction.transactionDate = new Date(transactionDate || Date.now());

        if (isNaN(transaction.amount)) {
            return res.status(400).json({ error: "Invalid amount provided" });
        }

        await AppDataSource.transaction(async (manager) => {
            // Save transaction
            const savedTransaction = await manager.save(transaction);

            // Update User Balance
            // Handle decimal as string (returned by pg driver) safely
            const currentBalance = parseFloat(user.totalBalance.toString() || '0');
            const txnAmount = parseFloat(savedTransaction.amount.toString());

            if (savedTransaction.type === TransactionType.CREDIT) {
                user.totalBalance = currentBalance + txnAmount;
            } else {
                user.totalBalance = currentBalance - txnAmount;
            }

            await manager.save(user);
        });

        res.json(transaction);
    } catch (error: any) {
        console.error("Error creating transaction:", {
            message: error.message,
            stack: error.stack,
            body: req.body
        });
        res.status(500).json({
            error: "Internal Server Error",
            details: error.message
        });
    }
});

// DELETE /api/transactions/:id (Discard)
router.delete('/:id', async (req: AuthenticatedRequest, res) => {
    const { id } = req.params;

    try {
        const repo = AppDataSource.getRepository(Transaction);
        const transaction = await repo.findOneBy({ id, userId: req.userId! });

        if (!transaction) {
            return res.status(404).json({ error: "Transaction not found" });
        }

        transaction.status = TransactionStatus.DISCARDED;
        await repo.save(transaction);

        res.json({ message: "Transaction discarded" });
    } catch (error) {
        console.error("Error discarding transaction:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

export default router;

import express from 'express';
import { AppDataSource } from '../config/data-source';
import { Transaction, TransactionStatus, TransactionType } from '../models/Transaction';
import { User } from '../models/User';
import {
    isValidTransactionType,
    isValidUuid,
    parsePositiveAmount,
    sanitizeDescription,
} from '../utils/transactionValidation';

const router = express.Router();

// GET /api/transactions/history (Confirmed transactions sorted by date)
router.get('/history', async (req, res) => {
    const { userId } = req.query;

    if (!isValidUuid(userId)) {
        return res.status(400).json({ error: "Valid userId is required" });
    }

    try {
        const transactionRepo = AppDataSource.getRepository(Transaction);
        const transactions = await transactionRepo.find({
            where: {
                userId,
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

// GET /api/transactions/pending?userId=...
router.get('/pending', async (req, res) => {
    const { userId } = req.query;

    if (!isValidUuid(userId)) {
        return res.status(400).json({ error: "Valid userId is required" });
    }

    try {
        const repo = AppDataSource.getRepository(Transaction);
        const transactions = await repo.find({
            where: {
                userId,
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
router.post('/:id/confirm', async (req, res) => {
    const { id } = req.params;
    const { amount, description } = req.body; // Allow editing details

    if (!isValidUuid(id)) {
        return res.status(400).json({ error: "Invalid transaction id" });
    }

    let parsedOverrideAmount: number | null = null;
    if (amount !== undefined) {
        parsedOverrideAmount = parsePositiveAmount(amount);
        if (parsedOverrideAmount === null) {
            return res.status(400).json({ error: "Amount must be a positive finite number" });
        }
    }

    try {
        const result = await AppDataSource.transaction(async (manager) => {
            const transaction = await manager.findOne(Transaction, {
                where: { id },
                lock: { mode: 'pessimistic_write' }
            });

            if (!transaction) {
                return { status: 404 as const, body: { error: "Transaction not found" } };
            }

            if (transaction.status !== TransactionStatus.PENDING) {
                return {
                    status: 400 as const,
                    body: { error: `Transaction cannot be confirmed from status ${transaction.status}` }
                };
            }

            const user = await manager.findOne(User, {
                where: { id: transaction.userId },
                lock: { mode: 'pessimistic_write' }
            });

            if (!user) {
                return { status: 500 as const, body: { error: "Transaction User not found or not loaded" } };
            }

            if (parsedOverrideAmount !== null) {
                transaction.amount = parsedOverrideAmount;
            }
            if (description !== undefined) {
                transaction.description = sanitizeDescription(description, transaction.description || 'Bank Transaction');
            }

            const txnAmount = parsePositiveAmount(transaction.amount);
            if (txnAmount === null || !isValidTransactionType(transaction.type)) {
                return { status: 400 as const, body: { error: "Invalid transaction amount or type" } };
            }

            transaction.status = TransactionStatus.CONFIRMED;
            await manager.save(transaction);

            const currentBalance = Number(user.totalBalance || 0);
            if (transaction.type === TransactionType.CREDIT) {
                user.totalBalance = currentBalance + txnAmount;
            } else {
                user.totalBalance = currentBalance - txnAmount;
            }

            await manager.save(user);
            return { status: 200 as const, body: transaction };
        });

        return res.status(result.status).json(result.body);

    } catch (error) {
        console.error("Error confirming transaction:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// POST /api/transactions (Manual Entry)
router.post('/', async (req, res) => {
    const { amount, description, type, transactionDate, userId } = req.body;

    if (!isValidUuid(userId)) {
        return res.status(400).json({ error: "Valid userId is required" });
    }

    const parsedAmount = parsePositiveAmount(amount);
    if (parsedAmount === null) {
        return res.status(400).json({ error: "Amount must be a positive finite number" });
    }

    if (!isValidTransactionType(type)) {
        return res.status(400).json({ error: "Type must be CREDIT or DEBIT" });
    }

    const parsedDate = transactionDate ? new Date(transactionDate) : new Date();
    if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({ error: "Invalid transactionDate provided" });
    }

    try {
        const result = await AppDataSource.transaction(async (manager) => {
            const user = await manager.findOne(User, {
                where: { id: userId },
                lock: { mode: 'pessimistic_write' }
            });

            if (!user) {
                return { status: 404 as const, body: { error: "User not found" } };
            }

            const transaction = new Transaction();
            transaction.userId = userId;
            transaction.amount = parsedAmount;
            transaction.description = sanitizeDescription(description, "Manual Entry");
            transaction.type = type;
            transaction.status = TransactionStatus.CONFIRMED;
            transaction.transactionDate = parsedDate;

            const savedTransaction = await manager.save(transaction);

            const currentBalance = parseFloat(user.totalBalance.toString() || '0');
            if (savedTransaction.type === TransactionType.CREDIT) {
                user.totalBalance = currentBalance + parsedAmount;
            } else {
                user.totalBalance = currentBalance - parsedAmount;
            }

            await manager.save(user);
            return { status: 200 as const, body: savedTransaction };
        });

        return res.status(result.status).json(result.body);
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
router.delete('/:id', async (req, res) => {
    const { id } = req.params;

    if (!isValidUuid(id)) {
        return res.status(400).json({ error: "Invalid transaction id" });
    }

    try {
        const result = await AppDataSource.transaction(async (manager) => {
            const transaction = await manager.findOne(Transaction, {
                where: { id },
                lock: { mode: 'pessimistic_write' }
            });

            if (!transaction) {
                return { status: 404 as const, body: { error: "Transaction not found" } };
            }

            if (transaction.status !== TransactionStatus.PENDING) {
                return {
                    status: 400 as const,
                    body: { error: `Only PENDING transactions can be discarded (current: ${transaction.status})` }
                };
            }

            transaction.status = TransactionStatus.DISCARDED;
            await manager.save(transaction);

            return { status: 200 as const, body: { message: "Transaction discarded" } };
        });

        return res.status(result.status).json(result.body);
    } catch (error) {
        console.error("Error discarding transaction:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

export default router;

import express from 'express';
import { AppDataSource } from '../config/data-source';
import { User } from '../models/User';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth';

const router = express.Router();

// GET /api/users/:id
router.get('/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { id } = req.params;

    if (id !== req.userId) {
        return res.status(403).json({ error: "Forbidden" });
    }

    try {
        const repo = AppDataSource.getRepository(User);
        const user = await repo.findOneBy({ id: req.userId });

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        res.json({
            id: user.id,
            email: user.email,
            totalBalance: Number(user.totalBalance),
            currencyCode: user.currencyCode
        });
    } catch (error) {
        console.error("Error fetching user:", error);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

export default router;

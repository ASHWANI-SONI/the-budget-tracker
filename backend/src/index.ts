import "reflect-metadata";
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { AppDataSource } from './config/data-source';
import authRoutes from './routes/auth';
import transactionRoutes from './routes/transactions';
import userRoutes from './routes/users';
import webhookRoutes from './routes/webhook';
import { seedDatabase } from './services/db/seeder';
import { createRateLimiter, securityHeaders } from './middleware/security';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeaders);

// Configure CORS for production
const rawOrigin = process.env.FRONTEND_URL || 'http://localhost:5173';
const corsOptions = {
    origin: rawOrigin.replace(/\/$/, ''),
    credentials: true,
};
app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));

const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    keyPrefix: 'auth',
});
const apiRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 200,
    keyPrefix: 'api',
});
const webhookRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 120,
    keyPrefix: 'webhook',
});

app.use('/api/auth', authRateLimiter, authRoutes);
app.use('/api/transactions', apiRateLimiter, transactionRoutes);
app.use('/api/users', apiRateLimiter, userRoutes);
app.use('/api/webhook', webhookRateLimiter, webhookRoutes);

app.get('/', (req, res) => {
    res.send('Budget Tracker API is running');
});

AppDataSource.initialize()
    .then(async () => {
        console.log("Data Source has been initialized!");
        await seedDatabase();
        app.listen(PORT, () => {
            console.log(`Server is running on port ${PORT}`);
        });
    })
    .catch((err) => {
        console.error("Error during Data Source initialization", err);
    });

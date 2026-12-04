import express from 'express';
import { getAuthUrl, getTokens, getUserInfo } from '../services/google/auth';
import { AppDataSource } from '../config/data-source';
import { User } from '../models/User';
import { issueAuthCode, consumeAuthCode, signSessionToken } from '../middleware/auth';

const router = express.Router();

// GET /api/auth/google
// Redirects user to Google Login
router.get('/google', (req, res) => {
    const url = getAuthUrl();
    res.redirect(url);
});

// GET /api/auth/google/callback
// Handles Google callback, gets tokens, creates/updates user
router.get('/google/callback', async (req, res) => {
    const code = req.query.code as string;

    if (!code) {
        return res.status(400).json({ error: 'No code provided' });
    }

    try {
        const tokens = await getTokens(code);
        const userInfo = await getUserInfo(tokens.access_token!);

        const userRepository = AppDataSource.getRepository(User);

        let user = await userRepository.findOneBy({ googleId: userInfo.id! });

        if (!user) {
            // Create new user
            user = new User();
            user.email = userInfo.email!;
            user.googleId = userInfo.id!;
            user.totalBalance = 0; // Default
        }

        // Update tokens
        user.accessToken = tokens.access_token!;
        if (tokens.refresh_token) {
            user.refreshToken = tokens.refresh_token;
        }

        await userRepository.save(user);

        // Setup Gmail watch for this user (to receive push notifications)
        try {
            const { getGmailClient, setupGmailWatch } = await import('../services/google/auth');
            await setupGmailWatch(tokens.access_token!, tokens.refresh_token || undefined);
            console.log('Gmail watch activated for user:', user.email);
        } catch (watchError) {
            console.error('Failed to setup Gmail watch:', watchError);
            // Continue anyway - user can still use the app
        }

        // Redirect to Frontend Dashboard with a short-lived one-time code instead of raw userId
        const authCode = issueAuthCode(user.id);
        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
        res.redirect(`${frontendUrl}/dashboard?code=${encodeURIComponent(authCode)}`);

    } catch (error: any) {
        console.error('Error during Google Auth Callback:', {
            message: error.message,
            stack: error.stack,
            response: error.response?.data
        });
        res.status(500).json({
            error: 'Authentication failed',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// POST /api/auth/exchange
// Exchanges a single-use auth code for a signed session JWT
router.post('/exchange', async (req, res) => {
    const { code } = req.body;
    if (!code || typeof code !== 'string') {
        return res.status(400).json({ error: 'Missing authorization code' });
    }

    const userId = consumeAuthCode(code);
    if (!userId) {
        return res.status(401).json({ error: 'Invalid or expired authorization code' });
    }

    try {
        const userRepository = AppDataSource.getRepository(User);
        const user = await userRepository.findOneBy({ id: userId });
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const token = signSessionToken(user.id);
        res.json({
            token,
            user: {
                id: user.id,
                email: user.email,
                totalBalance: Number(user.totalBalance),
                currencyCode: user.currencyCode,
            },
        });
    } catch (error) {
        console.error('Error during auth code exchange:', error);
        res.status(500).json({ error: 'Authentication exchange failed' });
    }
});

export default router;

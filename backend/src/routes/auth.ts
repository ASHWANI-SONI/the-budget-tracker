import express from 'express';
import { getAuthUrl, getTokens, getUserInfo } from '../services/google/auth';
import { AppDataSource } from '../config/data-source';
import { User } from '../models/User';
import { createOAuthState, OAUTH_STATE_COOKIE_NAME, verifyOAuthState } from '../utils/oauthState';

const router = express.Router();

// GET /api/auth/google
// Redirects user to Google Login with CSRF state cookie
router.get('/google', (req, res) => {
    const { state, signedCookieValue, maxAgeMs } = createOAuthState();
    res.cookie(OAUTH_STATE_COOKIE_NAME, signedCookieValue, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: maxAgeMs,
    });
    const url = getAuthUrl(state);
    res.redirect(url);
});

// GET /api/auth/google/callback
// Handles Google callback, verifies CSRF state, gets tokens, creates/updates user
router.get('/google/callback', async (req, res) => {
    const code = req.query.code as string;
    const state = req.query.state as string | undefined;

    const isValidState = verifyOAuthState(req.headers.cookie, state);
    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
    });

    if (!isValidState) {
        return res.status(403).json({ error: 'Invalid or expired OAuth state' });
    }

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

        // Redirect to Frontend Dashboard
        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
        res.redirect(`${frontendUrl}/dashboard?userId=${user.id}`);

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

export default router;

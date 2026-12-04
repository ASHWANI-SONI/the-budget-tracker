import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

export interface AuthenticatedRequest extends Request {
    userId?: string;
}

interface JwtPayload {
    sub: string;
    iat: number;
    exp: number;
}

interface AuthCodeEntry {
    userId: string;
    expiresAt: number;
}

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const AUTH_CODE_TTL_MS = 60 * 1000; // 60 seconds
const MAX_PENDING_AUTH_CODES = 1000;

let ephemeralDevSecret: string | null = null;
const authCodeStore = new Map<string, AuthCodeEntry>();

function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (secret && secret.length >= 32) {
        return secret;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET environment variable (min 32 chars) must be set in production');
    }
    if (!ephemeralDevSecret) {
        ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
        console.warn('[Auth] JWT_SECRET is not set (or <32 chars); using an ephemeral development secret.');
    }
    return ephemeralDevSecret;
}

function base64UrlEncode(input: Buffer | string): string {
    const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
    return buf.toString('base64url');
}

function base64UrlDecode(input: string): string {
    return Buffer.from(input, 'base64url').toString('utf8');
}

/**
 * Signs an HS256 JWT containing the authenticated user's ID as `sub`.
 */
export function signSessionToken(userId: string): string {
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
        JSON.stringify({
            sub: userId,
            iat: now,
            exp: now + SESSION_TTL_SECONDS,
        })
    );
    const signingInput = `${header}.${payload}`;
    const signature = crypto
        .createHmac('sha256', getJwtSecret())
        .update(signingInput)
        .digest('base64url');

    return `${signingInput}.${signature}`;
}

/**
 * Verifies an HS256 JWT and returns its payload, or null if invalid/expired.
 */
export function verifySessionToken(token: string): JwtPayload | null {
    const parts = token.split('.');
    if (parts.length !== 3) {
        return null;
    }

    const [encodedHeader, encodedPayload, encodedSig] = parts;
    if (!encodedHeader || !encodedPayload || !encodedSig) {
        return null;
    }

    try {
        const header = JSON.parse(base64UrlDecode(encodedHeader)) as { alg?: string; typ?: string };
        if (header.alg !== 'HS256' || header.typ !== 'JWT') {
            return null;
        }

        const signingInput = `${encodedHeader}.${encodedPayload}`;
        const expectedSig = crypto
            .createHmac('sha256', getJwtSecret())
            .update(signingInput)
            .digest();
        const providedSig = Buffer.from(encodedSig, 'base64url');

        if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
            return null;
        }

        const payload = JSON.parse(base64UrlDecode(encodedPayload)) as JwtPayload;
        if (!payload.sub || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') {
            return null;
        }

        const now = Math.floor(Date.now() / 1000);
        if (payload.exp <= now) {
            return null;
        }

        return payload;
    } catch {
        return null;
    }
}

/**
 * Issues a single-use, short-lived authorization code so OAuth callback redirects
 * do not expose raw user IDs or session tokens in URLs.
 */
export function issueAuthCode(userId: string): string {
    const now = Date.now();
    for (const [key, entry] of authCodeStore.entries()) {
        if (entry.expiresAt <= now) {
            authCodeStore.delete(key);
        }
    }
    if (authCodeStore.size >= MAX_PENDING_AUTH_CODES) {
        const oldestKey = authCodeStore.keys().next().value;
        if (oldestKey) {
            authCodeStore.delete(oldestKey);
        }
    }

    const code = crypto.randomBytes(32).toString('base64url');
    authCodeStore.set(code, {
        userId,
        expiresAt: now + AUTH_CODE_TTL_MS,
    });
    return code;
}

/**
 * Consumes a single-use authorization code and returns the associated userId, or null.
 */
export function consumeAuthCode(code: string): string | null {
    if (!code || typeof code !== 'string') {
        return null;
    }
    const entry = authCodeStore.get(code);
    authCodeStore.delete(code);
    if (!entry || entry.expiresAt <= Date.now()) {
        return null;
    }
    return entry.userId;
}

/**
 * Express middleware that requires a valid Bearer JWT and sets `req.userId`.
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }

    try {
        const payload = verifySessionToken(token);
        if (!payload) {
            res.status(401).json({ error: 'Invalid or expired token' });
            return;
        }
        req.userId = payload.sub;
        next();
    } catch (error) {
        console.error('[Auth] Token verification error:', error);
        res.status(500).json({ error: 'Authentication verification failed' });
    }
}

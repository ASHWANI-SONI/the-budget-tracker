import { Request, Response, NextFunction } from 'express';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Sets defensive HTTP security headers on all API responses.
 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
}

interface RateLimitOptions {
    windowMs: number;
    maxRequests: number;
    keyPrefix?: string;
}

interface RateLimitEntry {
    count: number;
    resetAt: number;
}

const MAX_BUCKETS = 10000;

/**
 * Creates a fixed-window per-IP rate limiter middleware.
 */
export function createRateLimiter(options: RateLimitOptions) {
    const { windowMs, maxRequests, keyPrefix = 'global' } = options;
    const buckets = new Map<string, RateLimitEntry>();

    return (req: Request, res: Response, next: NextFunction): void => {
        const now = Date.now();
        const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
        const key = `${keyPrefix}:${clientIp}`;

        if (buckets.size >= MAX_BUCKETS) {
            for (const [entryKey, entry] of buckets.entries()) {
                if (entry.resetAt <= now) {
                    buckets.delete(entryKey);
                }
            }
            if (buckets.size >= MAX_BUCKETS) {
                const oldestKey = buckets.keys().next().value;
                if (oldestKey) buckets.delete(oldestKey);
            }
        }

        let entry = buckets.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            buckets.set(key, entry);
        }

        entry.count += 1;
        const remaining = Math.max(0, maxRequests - entry.count);

        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        res.setHeader('X-RateLimit-Remaining', String(remaining));

        if (entry.count > maxRequests) {
            const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfterSeconds));
            res.status(429).json({ error: 'Too many requests, please try again later.' });
            return;
        }

        next();
    };
}

/**
 * Validates that a route parameter is a valid UUID before hitting PostgreSQL.
 */
export function validateUuidParam(paramName: string) {
    return (req: Request, res: Response, next: NextFunction): void => {
        const value = req.params[paramName];
        if (!value || !UUID_REGEX.test(value)) {
            res.status(400).json({ error: `Invalid ${paramName} parameter` });
            return;
        }
        next();
    };
}

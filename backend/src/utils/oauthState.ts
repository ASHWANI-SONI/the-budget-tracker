import crypto from 'crypto';

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

let ephemeralStateSecret: string | null = null;

function getStateSecret(): string {
    const secret = process.env.OAUTH_STATE_SECRET || process.env.GOOGLE_CLIENT_SECRET;
    if (secret && secret !== 'placeholder') {
        return secret;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('OAUTH_STATE_SECRET or GOOGLE_CLIENT_SECRET must be configured in production');
    }
    if (!ephemeralStateSecret) {
        ephemeralStateSecret = crypto.randomBytes(32).toString('hex');
    }
    return ephemeralStateSecret;
}

function timingSafeEqualStr(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates a cryptographically random OAuth `state` token and its HMAC-signed cookie value.
 */
export function createOAuthState(): { state: string; signedCookieValue: string; maxAgeMs: number } {
    const state = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + OAUTH_STATE_TTL_MS;
    const payload = `${state}.${expiresAt}`;
    const sig = crypto.createHmac('sha256', getStateSecret()).update(payload).digest('base64url');
    return {
        state,
        signedCookieValue: `${payload}.${sig}`,
        maxAgeMs: OAUTH_STATE_TTL_MS,
    };
}

/**
 * Parses a named cookie from an HTTP `Cookie` header.
 */
export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
    if (!cookieHeader) {
        return null;
    }
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
        const idx = pair.indexOf('=');
        if (idx === -1) continue;
        const key = pair.slice(0, idx).trim();
        if (key === name) {
            return decodeURIComponent(pair.slice(idx + 1).trim());
        }
    }
    return null;
}

/**
 * Verifies the OAuth `state` query parameter against the signed `oauth_state` cookie.
 */
export function verifyOAuthState(cookieHeader: string | undefined, queryState: string | undefined): boolean {
    if (!queryState || typeof queryState !== 'string') {
        return false;
    }

    const signedValue = parseCookieValue(cookieHeader, OAUTH_STATE_COOKIE_NAME);
    if (!signedValue) {
        return false;
    }

    const parts = signedValue.split('.');
    if (parts.length !== 3) {
        return false;
    }

    const [cookieState, expiresAtStr, providedSig] = parts;
    if (!cookieState || !expiresAtStr || !providedSig) {
        return false;
    }

    const expiresAt = Number(expiresAtStr);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        return false;
    }

    const payload = `${cookieState}.${expiresAtStr}`;
    const expectedSig = crypto.createHmac('sha256', getStateSecret()).update(payload).digest('base64url');
    if (!timingSafeEqualStr(providedSig, expectedSig)) {
        return false;
    }

    return timingSafeEqualStr(cookieState, queryState);
}

import crypto from 'crypto';
import { Request } from 'express';
import { getOAuth2Client } from '../services/google/auth';

const EMAIL_ADDR_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/**
 * Extracts the normalized email address from an RFC 5322 `From` header
 * (e.g. `"HDFC Bank" <alerts@hdfcbank.bank.in>` -> `alerts@hdfcbank.bank.in`).
 * Rejects display-name spoofing by never matching against the display name.
 */
export function extractEmailAddress(fromHeader: string): string | null {
    if (!fromHeader || typeof fromHeader !== 'string') {
        return null;
    }

    const trimmed = fromHeader.trim();
    const angleMatch = trimmed.match(/<([^<>]+)>\s*$/);
    const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();

    if (!EMAIL_ADDR_REGEX.test(candidate)) {
        return null;
    }

    return candidate;
}

/**
 * Checks whether an email `From` header matches the expected bank sender address exactly.
 */
export function isExactSenderMatch(fromHeader: string, expectedSenderEmail: string): boolean {
    if (!expectedSenderEmail) {
        return true;
    }
    const extracted = extractEmailAddress(fromHeader);
    if (!extracted) {
        return false;
    }
    return extracted === expectedSenderEmail.trim().toLowerCase();
}

function timingSafeStringEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies that an incoming Pub/Sub push request is authentic using either:
 * 1. A Google Pub/Sub OIDC Bearer JWT (when `PUBSUB_AUDIENCE` is configured), or
 * 2. A shared secret token (`PUBSUB_VERIFICATION_TOKEN`) in `?token=` or `x-webhook-token`.
 */
export async function verifyPubSubRequest(
    req: Request
): Promise<{ authorized: boolean; status: number; reason?: string }> {
    const expectedAudience = process.env.PUBSUB_AUDIENCE;
    const expectedServiceAccount = process.env.PUBSUB_SERVICE_ACCOUNT_EMAIL;
    const expectedToken = process.env.PUBSUB_VERIFICATION_TOKEN;

    if (!expectedAudience && !expectedToken) {
        if (process.env.NODE_ENV === 'production') {
            return {
                authorized: false,
                status: 503,
                reason: 'Pub/Sub webhook verification is not configured',
            };
        }
        return { authorized: true, status: 200 };
    }

    // Check shared secret token if configured
    if (expectedToken) {
        const providedHeaderToken =
            typeof req.headers['x-webhook-token'] === 'string' ? req.headers['x-webhook-token'] : '';
        const providedQueryToken = typeof req.query.token === 'string' ? req.query.token : '';
        const providedToken = providedHeaderToken || providedQueryToken;

        if (providedToken && timingSafeStringEqual(providedToken, expectedToken)) {
            return { authorized: true, status: 200 };
        }
        if (!expectedAudience) {
            return { authorized: false, status: 401, reason: 'Invalid webhook verification token' };
        }
    }

    // Verify Google Pub/Sub OIDC Bearer JWT if audience is configured
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return { authorized: false, status: 401, reason: 'Missing Pub/Sub Bearer token' };
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
        return { authorized: false, status: 401, reason: 'Empty Pub/Sub Bearer token' };
    }

    try {
        const client = getOAuth2Client();
        const ticket = await client.verifyIdToken({
            idToken,
            audience: expectedAudience,
        });
        const payload = ticket.getPayload();
        if (!payload) {
            return { authorized: false, status: 401, reason: 'Invalid OIDC token payload' };
        }

        const validIssuer =
            payload.iss === 'accounts.google.com' || payload.iss === 'https://accounts.google.com';
        if (!validIssuer || !payload.email_verified) {
            return { authorized: false, status: 401, reason: 'Untrusted OIDC issuer or unverified email' };
        }

        if (
            expectedServiceAccount &&
            payload.email?.toLowerCase() !== expectedServiceAccount.trim().toLowerCase()
        ) {
            return { authorized: false, status: 403, reason: 'Unexpected Pub/Sub service account' };
        }

        return { authorized: true, status: 200 };
    } catch {
        return { authorized: false, status: 401, reason: 'Failed to verify Pub/Sub OIDC token' };
    }
}

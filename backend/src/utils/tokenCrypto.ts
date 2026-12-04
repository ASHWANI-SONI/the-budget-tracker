import crypto from 'crypto';

const ENCRYPTED_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

let ephemeralDevKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
    const rawKey = process.env.TOKEN_ENCRYPTION_KEY;
    if (rawKey && rawKey.length > 0) {
        if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
            return Buffer.from(rawKey, 'hex');
        }
        return crypto.createHash('sha256').update(rawKey, 'utf8').digest();
    }

    if (process.env.NODE_ENV === 'production') {
        throw new Error('TOKEN_ENCRYPTION_KEY environment variable must be set in production');
    }

    if (!ephemeralDevKey) {
        ephemeralDevKey = crypto.randomBytes(32);
        console.warn('[TokenCrypto] TOKEN_ENCRYPTION_KEY is not set; using an ephemeral development key.');
    }
    return ephemeralDevKey;
}

/**
 * Encrypts a sensitive OAuth token with AES-256-GCM before storing in the database.
 */
export function encryptToken(plaintext: string): string {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${ENCRYPTED_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted token. Passes through legacy unencrypted values
 * that do not carry the `enc:v1:` prefix to allow seamless migration.
 */
export function decryptToken(storedValue: string): string {
    if (!storedValue.startsWith(ENCRYPTED_PREFIX)) {
        return storedValue;
    }

    const encodedParts = storedValue.slice(ENCRYPTED_PREFIX.length).split(':');
    if (encodedParts.length !== 3) {
        throw new Error('Malformed encrypted token format');
    }

    const [ivB64, tagB64, cipherB64] = encodedParts;
    const iv = Buffer.from(ivB64, 'base64url');
    const authTag = Buffer.from(tagB64, 'base64url');
    const ciphertext = Buffer.from(cipherB64, 'base64url');

    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
}

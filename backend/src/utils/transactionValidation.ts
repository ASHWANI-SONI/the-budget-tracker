import { TransactionType } from '../models/Transaction';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_DECIMAL_AMOUNT = 1e15 - 1; // Fits decimal(19, 4)

/**
 * Validates that a value is a UUID string.
 */
export function isValidUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Validates that a transaction type is strictly CREDIT or DEBIT.
 */
export function isValidTransactionType(value: unknown): value is TransactionType {
    return value === TransactionType.CREDIT || value === TransactionType.DEBIT;
}

/**
 * Parses and validates a positive finite monetary amount suitable for decimal(19, 4).
 * Returns null if the value is missing, non-numeric, NaN, Infinity, <= 0, or overflows precision.
 */
export function parsePositiveAmount(value: unknown): number | null {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
        return null;
    }

    const num = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(num) || num <= 0 || num > MAX_DECIMAL_AMOUNT) {
        return null;
    }

    return Math.round(num * 10000) / 10000;
}

/**
 * Sanitizes and bounds a transaction description string.
 */
export function sanitizeDescription(value: unknown, fallback: string): string {
    if (typeof value !== 'string') {
        return fallback;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return fallback;
    }
    return trimmed.slice(0, 500);
}

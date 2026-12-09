import { createHash } from 'node:crypto';

export type WalletOperation = 'deposit' | 'withdraw' | 'transfer';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** JSON with object keys sorted, so equal values always serialize equally. */
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Fingerprint of one wallet request. `accountIds` keeps the order of the
 * operation (for a transfer: source, then destination) and `amount` must be
 * the canonical amount string.
 */
export function requestHash(
  operation: WalletOperation,
  accountIds: number[],
  amount: string,
): string {
  const payload = canonicalJson({ operation, accountIds, amount });
  return createHash('sha256').update(payload).digest('hex');
}

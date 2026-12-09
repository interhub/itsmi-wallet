import { describe, expect, it } from 'vitest';
import { walletError } from '../../src/wallet/errors.js';
import {
  toTransaction,
  type TransactionRow,
} from '../../src/wallet/wallet.queries.js';

function row(overrides: Partial<TransactionRow>): TransactionRow {
  return {
    id: 1,
    account_from: 101,
    account_to: 102,
    amount: '100.3000',
    status: 'COMPLETED',
    parent_id: null,
    created_at: new Date('2026-01-31T23:59:59.999Z'),
    ...overrides,
  };
}

describe('toTransaction', () => {
  it('maps a missing source to a deposit', () => {
    expect(toTransaction(row({ account_from: null })).type).toBe('DEPOSIT');
  });

  it('maps a missing destination to a withdrawal', () => {
    expect(toTransaction(row({ account_to: null })).type).toBe('WITHDRAWAL');
  });

  it('maps two accounts to a transfer', () => {
    expect(toTransaction(row({})).type).toBe('TRANSFER');
  });

  it('formats the amount canonically and keeps the other fields', () => {
    const result = toTransaction(row({ id: 5, parent_id: 4 }));
    expect(result).toMatchObject({
      id: 5,
      accountFromId: 101,
      accountToId: 102,
      amount: '100.30',
      status: 'COMPLETED',
      parentId: 4,
    });
    expect(result.createdAt.toISOString()).toBe('2026-01-31T23:59:59.999Z');
  });
});

describe('walletError', () => {
  it('exposes the code in extensions', () => {
    const error = walletError('INSUFFICIENT_FUNDS', 'no money');
    expect(error.message).toBe('no money');
    expect(error.extensions.code).toBe('INSUFFICIENT_FUNDS');
  });
});

import { Prisma } from '../generated/prisma/client.js';
import { formatMoney, parseStoredMoney, type Money } from './money.js';
import { Account } from './models/account.model.js';
import { MonthlyStat } from './models/monthly-stat.model.js';
import {
  Transaction,
  TransactionStatus,
  TransactionType,
} from './models/transaction.model.js';
import { User } from './models/user.model.js';

/** Anything that can run raw SQL: the Prisma client or a transaction client. */
export type SqlClient = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface AccountBalance {
  balance: Money;
  available: Money;
}

export interface LockedAccount {
  id: number;
  currency: string;
}

export interface TransactionRow {
  id: number;
  account_from: number | null;
  account_to: number | null;
  amount: string;
  status: string;
  parent_id: number | null;
  created_at: Date;
}

export const TRANSACTION_COLUMNS = Prisma.sql`
  id, account_from, account_to, amount::text AS amount,
  status::text AS status, parent_id, created_at`;

export function toTransaction(row: TransactionRow): Transaction {
  let type = TransactionType.TRANSFER;
  if (row.account_from === null) {
    type = TransactionType.DEPOSIT;
  } else if (row.account_to === null) {
    type = TransactionType.WITHDRAWAL;
  }
  return {
    id: row.id,
    accountFromId: row.account_from,
    accountToId: row.account_to,
    amount: formatMoney(row.amount),
    status: row.status as TransactionStatus,
    parentId: row.parent_id,
    createdAt: row.created_at,
    type,
  };
}

export async function findUserByName(
  db: SqlClient,
  name: string,
): Promise<User | null> {
  const rows = await db.$queryRaw<User[]>`
    SELECT id, name FROM users WHERE name = ${name} ORDER BY id LIMIT 1`;
  return rows[0] ?? null;
}

export async function findAccountsByUserIds(
  db: SqlClient,
  userIds: readonly number[],
): Promise<Map<number, Account[]>> {
  const rows = await db.$queryRaw<
    { id: number; user_id: number; currency: string }[]
  >`
    SELECT id, user_id, currency FROM accounts
    WHERE user_id = ANY(${userIds}::int[])
    ORDER BY id`;
  const byUser = new Map<number, Account[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push({ id: row.id, currency: row.currency });
    byUser.set(row.user_id, list);
  }
  return byUser;
}

/**
 * Balance and available funds of many accounts in one statement.
 * balance = COMPLETED incoming - COMPLETED outgoing.
 * available = balance - active holds on outgoing money (a HELD row with no
 * COMPLETED child that settled it).
 */
export async function findBalances(
  db: SqlClient,
  accountIds: readonly number[],
): Promise<Map<number, AccountBalance>> {
  const rows = await db.$queryRaw<
    { id: number; balance: string; available: string }[]
  >`
    SELECT a.id, b.balance::text AS balance, (b.balance - b.held)::text AS available
    FROM accounts a
    CROSS JOIN LATERAL (
      SELECT
        COALESCE((SELECT SUM(t.amount) FROM transactions t
                  WHERE t.account_to = a.id AND t.status = 'COMPLETED'), 0)
        - COALESCE((SELECT SUM(t.amount) FROM transactions t
                    WHERE t.account_from = a.id AND t.status = 'COMPLETED'), 0)
        AS balance,
        COALESCE((SELECT SUM(h.amount) FROM transactions h
                  WHERE h.account_from = a.id AND h.status = 'HELD'
                    AND NOT EXISTS (SELECT 1 FROM transactions c
                                    WHERE c.parent_id = h.id
                                      AND c.status = 'COMPLETED')), 0)
        AS held
    ) b
    WHERE a.id = ANY(${accountIds}::int[])`;
  return new Map(
    rows.map((row) => [
      row.id,
      {
        balance: parseStoredMoney(row.balance),
        available: parseStoredMoney(row.available),
      },
    ]),
  );
}

interface MonthlyStatRow {
  key: number;
  month: string;
  currency: string;
  income: string;
  expense: string;
  count: number;
}

/**
 * Monthly income/expense for many users or many accounts in one statement.
 * Months are cut in UTC and only COMPLETED rows count. Money moving between
 * two accounts of the same user is neither income nor expense.
 */
async function findMonthlyStats(
  db: SqlClient,
  scope: 'user' | 'account',
  ids: readonly number[],
): Promise<Map<number, MonthlyStat[]>> {
  const key = Prisma.raw(scope === 'user' ? 'own.user_id' : 'own.id');
  const rows = await db.$queryRaw<MonthlyStatRow[]>`
    WITH legs AS (
      SELECT ${key} AS key, own.currency, t.amount, t.created_at, 'income' AS kind
      FROM transactions t
      JOIN accounts own ON own.id = t.account_to
      LEFT JOIN accounts other ON other.id = t.account_from
      WHERE t.status = 'COMPLETED'
        AND ${key} = ANY(${ids}::int[])
        AND (other.id IS NULL OR other.user_id <> own.user_id)
      UNION ALL
      SELECT ${key} AS key, own.currency, t.amount, t.created_at, 'expense' AS kind
      FROM transactions t
      JOIN accounts own ON own.id = t.account_from
      LEFT JOIN accounts other ON other.id = t.account_to
      WHERE t.status = 'COMPLETED'
        AND ${key} = ANY(${ids}::int[])
        AND (other.id IS NULL OR other.user_id <> own.user_id)
    )
    SELECT key,
           to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
           currency,
           COALESCE(SUM(amount) FILTER (WHERE kind = 'income'), 0)::text AS income,
           COALESCE(SUM(amount) FILTER (WHERE kind = 'expense'), 0)::text AS expense,
           COUNT(*)::int AS count
    FROM legs
    GROUP BY key, month, currency
    ORDER BY key, month, currency`;
  const byKey = new Map<number, MonthlyStat[]>();
  for (const row of rows) {
    const list = byKey.get(row.key) ?? [];
    list.push({
      month: row.month,
      currency: row.currency,
      income: formatMoney(row.income),
      expense: formatMoney(row.expense),
      count: row.count,
    });
    byKey.set(row.key, list);
  }
  return byKey;
}

export function findMonthlyStatsByUserIds(
  db: SqlClient,
  userIds: readonly number[],
): Promise<Map<number, MonthlyStat[]>> {
  return findMonthlyStats(db, 'user', userIds);
}

export function findMonthlyStatsByAccountIds(
  db: SqlClient,
  accountIds: readonly number[],
): Promise<Map<number, MonthlyStat[]>> {
  return findMonthlyStats(db, 'account', accountIds);
}

/** Every row touching each account on either side, oldest first. */
export async function findTransactionsByAccountIds(
  db: SqlClient,
  accountIds: readonly number[],
): Promise<Map<number, Transaction[]>> {
  const rows = await db.$queryRaw<TransactionRow[]>`
    SELECT ${TRANSACTION_COLUMNS}
    FROM transactions
    WHERE account_from = ANY(${accountIds}::int[])
       OR account_to = ANY(${accountIds}::int[])
    ORDER BY created_at, id`;
  const wanted = new Set(accountIds);
  const byAccount = new Map<number, Transaction[]>();
  for (const row of rows) {
    const transaction = toTransaction(row);
    for (const accountId of new Set([row.account_from, row.account_to])) {
      if (accountId === null || !wanted.has(accountId)) continue;
      const list = byAccount.get(accountId) ?? [];
      list.push(transaction);
      byAccount.set(accountId, list);
    }
  }
  return byAccount;
}

/** Locks the given accounts (ids ascending) until the transaction ends. */
export function lockAccounts(
  db: SqlClient,
  accountIds: readonly number[],
): Promise<LockedAccount[]> {
  return db.$queryRaw<LockedAccount[]>`
    SELECT id, currency FROM accounts
    WHERE id = ANY(${accountIds}::int[])
    ORDER BY id
    FOR UPDATE`;
}

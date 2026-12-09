import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Decimal } from 'decimal.js';

/**
 * Independent reference implementation of the wallet rules, computed from the
 * seed rows of the data migration. It shares no code with the application.
 */

export interface SeedUser {
  id: number;
  name: string;
}

export interface SeedAccount {
  id: number;
  userId: number;
  currency: string;
}

export type SeedStatus = 'HELD' | 'COMPLETED' | 'FAILED';

export interface SeedTransaction {
  id: number;
  from: number | null;
  to: number | null;
  amount: Decimal;
  status: SeedStatus;
  parentId: number | null;
  createdAt: Date;
}

export interface SeedData {
  users: SeedUser[];
  accounts: SeedAccount[];
  transactions: SeedTransaction[];
}

export interface ExpectedStat {
  month: string;
  currency: string;
  income: string;
  expense: string;
  count: number;
}

const SEED_MIGRATION = fileURLToPath(
  new URL(
    '../../prisma/migrations/20261201132417_data/migration.sql',
    import.meta.url,
  ),
);

function section(sql: string, table: string): string {
  const start = sql.indexOf(`INSERT INTO "${table}"`);
  if (start < 0) {
    throw new Error(`No INSERT for ${table}`);
  }
  const end = sql.indexOf(';', start);
  return sql.slice(start, end);
}

function nullableInt(token: string): number | null {
  return token === 'NULL' ? null : Number(token);
}

/** Turns "2026-01-31 23:30:00-05" into a Date (the offset is applied). */
function parseTimestamp(text: string): Date {
  const match =
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-]\d{2})$/.exec(text);
  if (!match) {
    throw new Error(`Unsupported timestamp ${text}`);
  }
  const date = new Date(`${match[1]}T${match[2]}${match[3]}:00`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp ${text}`);
  }
  return date;
}

export function loadSeed(): SeedData {
  const sql = readFileSync(SEED_MIGRATION, 'utf8');

  const users = [
    ...section(sql, 'users').matchAll(/\((\d+), '([^']+)'\)/g),
  ].map((match) => ({ id: Number(match[1]), name: match[2] }));
  const accounts = [
    ...section(sql, 'accounts').matchAll(/\((\d+), (\d+), '([A-Z]{3})'\)/g),
  ].map((match) => ({
    id: Number(match[1]),
    userId: Number(match[2]),
    currency: match[3],
  }));
  const transactions = [
    ...section(sql, 'transactions').matchAll(
      /\((\d+), (NULL|\d+), (NULL|\d+), ([\d.]+), '([A-Z]+)', (NULL|\d+), '([^']+)'\)/g,
    ),
  ].map((match) => ({
    id: Number(match[1]),
    from: nullableInt(match[2]),
    to: nullableInt(match[3]),
    amount: new Decimal(match[4]),
    status: match[5] as SeedStatus,
    parentId: nullableInt(match[6]),
    createdAt: parseTimestamp(match[7]),
  }));

  if (
    users.length === 0 ||
    accounts.length === 0 ||
    transactions.length === 0
  ) {
    throw new Error('Seed parser found no rows');
  }
  return { users, accounts, transactions };
}

export class ReferenceLedger {
  private readonly accountById: Map<number, SeedAccount>;

  constructor(readonly seed: SeedData) {
    this.accountById = new Map(seed.accounts.map((a) => [a.id, a]));
  }

  private account(id: number): SeedAccount {
    const account = this.accountById.get(id);
    if (!account) {
      throw new Error(`Unknown account ${id}`);
    }
    return account;
  }

  balance(accountId: number): Decimal {
    let total = new Decimal(0);
    for (const t of this.seed.transactions) {
      if (t.status !== 'COMPLETED') {
        continue;
      }
      if (t.to === accountId) {
        total = total.plus(t.amount);
      }
      if (t.from === accountId) {
        total = total.minus(t.amount);
      }
    }
    return total;
  }

  /** Money reserved by holds that are still open and leave the account. */
  reserved(accountId: number): Decimal {
    let total = new Decimal(0);
    for (const hold of this.seed.transactions) {
      if (hold.status !== 'HELD' || hold.from !== accountId) {
        continue;
      }
      const settled = this.seed.transactions.some(
        (child) => child.parentId === hold.id && child.status === 'COMPLETED',
      );
      if (!settled) {
        total = total.plus(hold.amount);
      }
    }
    return total;
  }

  available(accountId: number): Decimal {
    return this.balance(accountId).minus(this.reserved(accountId));
  }

  /** Rows touching the account on either side, any status, oldest first. */
  transactionsOf(accountId: number): SeedTransaction[] {
    return this.seed.transactions
      .filter((t) => t.from === accountId || t.to === accountId)
      .sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
      );
  }

  accountsOfUser(userId: number): SeedAccount[] {
    return this.seed.accounts.filter((a) => a.userId === userId);
  }

  /**
   * Monthly stats of a set of accounts that belong to one user. Money moving
   * between two accounts of the same user is neither income nor expense.
   */
  private statsFor(accountIds: Set<number>, userId: number): ExpectedStat[] {
    const buckets = new Map<
      string,
      {
        month: string;
        currency: string;
        income: Decimal;
        expense: Decimal;
        count: number;
      }
    >();
    const bucket = (month: string, currency: string) => {
      const key = `${month}|${currency}`;
      let entry = buckets.get(key);
      if (!entry) {
        entry = {
          month,
          currency,
          income: new Decimal(0),
          expense: new Decimal(0),
          count: 0,
        };
        buckets.set(key, entry);
      }
      return entry;
    };
    const isForeign = (id: number | null): boolean =>
      id === null || this.account(id).userId !== userId;

    for (const t of this.seed.transactions) {
      if (t.status !== 'COMPLETED') {
        continue;
      }
      const month = t.createdAt.toISOString().slice(0, 7);
      if (t.to !== null && accountIds.has(t.to) && isForeign(t.from)) {
        const entry = bucket(month, this.account(t.to).currency);
        entry.income = entry.income.plus(t.amount);
        entry.count += 1;
      }
      if (t.from !== null && accountIds.has(t.from) && isForeign(t.to)) {
        const entry = bucket(month, this.account(t.from).currency);
        entry.expense = entry.expense.plus(t.amount);
        entry.count += 1;
      }
    }
    return [...buckets.values()]
      .sort((a, b) =>
        a.month === b.month
          ? a.currency.localeCompare(b.currency)
          : a.month.localeCompare(b.month),
      )
      .map((entry) => ({
        month: entry.month,
        currency: entry.currency,
        income: entry.income.toFixed(2),
        expense: entry.expense.toFixed(2),
        count: entry.count,
      }));
  }

  userStats(userId: number): ExpectedStat[] {
    const ids = new Set(this.accountsOfUser(userId).map((a) => a.id));
    return this.statsFor(ids, userId);
  }

  accountStats(accountId: number): ExpectedStat[] {
    return this.statsFor(new Set([accountId]), this.account(accountId).userId);
  }
}

export function money(value: Decimal): string {
  return value.toFixed(2);
}

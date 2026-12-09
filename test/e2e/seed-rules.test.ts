import { Decimal } from 'decimal.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { gql, type TransactionView } from './helpers.js';
import {
  loadSeed,
  ReferenceLedger,
  type ExpectedStat,
} from './reference-ledger.js';

/**
 * Accounts 1001 (Alice Jr) and 501 (Charlotte) are changed by the mutation
 * tests, so their users are not compared with the seed.
 */
const MUTATED_USERS = new Set(['Alice Jr', 'Charlotte']);

interface StatView {
  month: string;
  currency: string;
  income: string;
  expense: string;
  count: number;
}

interface AccountView {
  id: number;
  currency: string;
  balance: string;
  available: string;
  monthlyStats: StatView[];
  transactions: TransactionView[];
}

interface UserView {
  id: number;
  name: string;
  monthlyStats: StatView[];
  accounts: AccountView[];
}

const FULL_QUERY = `query($name: String!) {
  user(name: $name) {
    id name
    monthlyStats { month currency income expense count }
    accounts {
      id currency balance available
      monthlyStats { month currency income expense count }
      transactions { id accountFromId accountToId amount status parentId createdAt type }
    }
  }
}`;

const seed = loadSeed();
const reference = new ReferenceLedger(seed);
const comparedUsers = seed.users.filter(
  (user) => !MUTATED_USERS.has(user.name),
);
const loaded = new Map<string, UserView>();

async function loadUser(name: string): Promise<UserView> {
  const result = await gql<{ user: UserView | null }>(FULL_QUERY, { name });
  expect(result.errors).toBeUndefined();
  if (!result.data?.user) {
    throw new Error(`User ${name} not found`);
  }
  return result.data.user;
}

function accountOf(user: string, accountId: number): AccountView {
  const account = loaded.get(user)?.accounts.find((a) => a.id === accountId);
  if (!account) {
    throw new Error(`Account ${accountId} of ${user} not loaded`);
  }
  return account;
}

function userStats(user: string): StatView[] {
  const view = loaded.get(user);
  if (!view) {
    throw new Error(`User ${user} not loaded`);
  }
  return view.monthlyStats;
}

function stat(
  month: string,
  currency: string,
  income: string,
  expense: string,
  count: number,
): StatView {
  return { month, currency, income, expense, count };
}

function expectedStats(stats: ExpectedStat[]): StatView[] {
  return stats.map((entry) => ({ ...entry }));
}

beforeAll(async () => {
  for (const user of comparedUsers) {
    loaded.set(user.name, await loadUser(user.name));
  }
});

describe('seed parser sanity', () => {
  it('reads every seed row of the migration', () => {
    expect(seed.users).toHaveLength(10);
    expect(seed.accounts).toHaveLength(19);
    expect(seed.transactions).toHaveLength(70);
  });
});

describe('generic comparison with the independent reference calculator', () => {
  it('compares 8 users (all except Alice Jr and Charlotte)', () => {
    expect(comparedUsers).toHaveLength(8);
  });

  it.each(comparedUsers.map((user) => [user.name, user.id] as const))(
    'user %s: id, accounts, balances, available, transactions and stats match',
    (name, id) => {
      const view = loaded.get(name);
      expect(view?.id).toBe(id);
      expect(view?.name).toBe(name);

      const expectedAccounts = reference.accountsOfUser(id);
      expect(view?.accounts.map((a) => [a.id, a.currency])).toEqual(
        expectedAccounts.map((a) => [a.id, a.currency]),
      );

      for (const expected of expectedAccounts) {
        const actual = accountOf(name, expected.id);
        expect(actual.balance, `balance of ${expected.id}`).toBe(
          reference.balance(expected.id).toFixed(2),
        );
        expect(actual.available, `available of ${expected.id}`).toBe(
          reference.available(expected.id).toFixed(2),
        );

        const expectedRows = reference.transactionsOf(expected.id);
        expect(
          actual.transactions.map((t) => t.id),
          `transaction ids of ${expected.id}`,
        ).toEqual(expectedRows.map((t) => t.id));
        expect(actual.transactions.length).toBe(expectedRows.length);

        actual.transactions.forEach((t, index) => {
          const row = expectedRows[index];
          expect(t.accountFromId).toBe(row.from);
          expect(t.accountToId).toBe(row.to);
          expect(t.amount).toBe(row.amount.toFixed(2));
          expect(t.status).toBe(row.status);
          expect(t.parentId).toBe(row.parentId);
          expect(new Date(t.createdAt).toISOString()).toBe(
            row.createdAt.toISOString(),
          );
          const type =
            row.from === null
              ? 'DEPOSIT'
              : row.to === null
                ? 'WITHDRAWAL'
                : 'TRANSFER';
          expect(t.type).toBe(type);
        });

        expect(
          actual.monthlyStats,
          `account monthlyStats of ${expected.id}`,
        ).toEqual(expectedStats(reference.accountStats(expected.id)));
      }

      expect(view?.monthlyStats).toEqual(
        expectedStats(reference.userStats(id)),
      );
    },
  );
});

describe('named rules with hand-verified values', () => {
  describe('Alice (user 1): accounts 101 USD, 102 USD, 103 EUR, 104 GBP', () => {
    it('balances and available of all four accounts', () => {
      const rows = loaded
        .get('Alice')
        ?.accounts.map((a) => [a.id, a.currency, a.balance, a.available]);
      expect(rows).toEqual([
        [101, 'USD', '5723.68', '5398.68'],
        [102, 'USD', '501.23', '301.23'],
        [103, 'EUR', '972.62', '972.62'],
        [104, 'GBP', '0.00', '0.00'],
      ]);
    });

    it('monthly stats are exactly the hand-computed rows', () => {
      expect(userStats('Alice')).toEqual([
        stat('2025-12', 'USD', '2500.10', '0.00', 1),
        stat('2026-01', 'USD', '2550.40', '265.66', 7),
        stat('2026-02', 'EUR', '1012.00', '59.97', 4),
        stat('2026-02', 'USD', '226.77', '1212.33', 10),
        stat('2026-03', 'EUR', '20.69', '0.10', 3),
        stat('2026-03', 'USD', '2500.10', '64.50', 2),
        stat('2026-12', 'USD', '0.00', '9.97', 1),
      ]);
    });
  });

  describe('COMPLETED rows only', () => {
    it('FAILED rows 17, 39, 57, 63, 65 move no money and have no stats', () => {
      // 39: failed 500.00 withdrawal from 103, so 103 stays at 972.62.
      expect(accountOf('Alice', 103).balance).toBe('972.62');
      // 57: failed 100.00 deposit to 203, so 203 is 200.00 - 50.00 = 150.00.
      expect(accountOf('Bob', 203).balance).toBe('150.00');
      // 63: failed 5000.00 withdrawal from 301.
      // 1250.00 in (58, 41) + 120.00 refund (62) - 125.00 (42) - 77.77 (59) - 120.00 (61).
      expect(accountOf('Charlie', 301).balance).toBe('1047.23');
      // 65: failed 300.00 deposit to 302, 64 is held: nothing arrived.
      expect(accountOf('Charlie', 302).balance).toBe('0.00');
      // 17: failed 150.00 transfer 101 -> 201 appears in neither balance
      // (Alice 101 has no -150.00, Bob 201 has no +150.00) and is still listed.
      expect(accountOf('Bob', 201).balance).toBe('620.57');
      const failed = accountOf('Alice', 101).transactions.find(
        (t) => t.id === 17,
      );
      expect(failed).toMatchObject({ status: 'FAILED', amount: '150.00' });
    });

    it('FAILED and HELD rows are absent from the monthly stats counts', () => {
      // Alice 2026-04 would have rows 32 (held) and 39 (failed): no such month.
      expect(userStats('Alice').some((s) => s.month === '2026-04')).toBe(false);
      // Charlie has 3 COMPLETED rows in 2026-01 (58, 41, 59), not 4.
      expect(userStats('Charlie')[0]).toEqual(
        stat('2026-01', 'USD', '1250.00', '77.77', 3),
      );
    });
  });

  describe('HELD incoming money', () => {
    it('row 27 (HELD deposit 1000.00 to 101) is not in balance or available', () => {
      // Counting it would give 6723.68 / 6398.68.
      expect(accountOf('Alice', 101).balance).toBe('5723.68');
      expect(accountOf('Alice', 101).available).toBe('5398.68');
    });

    it('row 64 (HELD deposit 300.00 to 302) changes nothing on 302', () => {
      expect(accountOf('Charlie', 302)).toMatchObject({
        balance: '0.00',
        available: '0.00',
      });
    });

    it('row 27 is in no monthly stat: Alice 2026-03 USD has only rows 28 and 24', () => {
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        ),
      ).toEqual(stat('2026-03', 'USD', '2500.10', '64.50', 2));
    });
  });

  describe('holds on outgoing money', () => {
    it('hold 4 settled by COMPLETED child 5: reserves nothing, counted once', () => {
      // 101 reserves exactly 325.00 = row 22 (300.00) + row 25 (25.00).
      // Reserving 4 (45.67) as well would give 5353.01.
      const account = accountOf('Alice', 101);
      expect(
        new Decimal(account.balance).minus(account.available).toFixed(2),
      ).toBe('325.00');
      // 45.67 leaves the balance once (row 5) and is the expense of 2026-01.
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-01' && s.currency === 'USD',
        )?.expense,
      ).toBe('265.66');
    });

    it('hold 60 settled by COMPLETED child 61 on 301: available equals balance', () => {
      expect(accountOf('Charlie', 301)).toMatchObject({
        balance: '1047.23',
        available: '1047.23',
      });
    });

    it('partial capture: hold 23 (80.00) captured by row 24 (64.50) is released fully', () => {
      // If the 15.50 remainder stayed reserved 101 would show 5383.18.
      expect(accountOf('Alice', 101).available).toBe('5398.68');
      // Only the captured 64.50 is an expense of 2026-03.
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        )?.expense,
      ).toBe('64.50');
    });

    it('hold 25 with FAILED child 26 stays active, 25.00 stays reserved', () => {
      // Without row 25 the reserved amount would be 300.00 only (row 22).
      const account = accountOf('Alice', 101);
      expect(
        new Decimal(account.balance).minus(account.available).toFixed(2),
      ).toBe('325.00');
      expect(account.available).not.toBe('5423.68');
    });

    it('active holds without any child reduce available: rows 32, 50, 56', () => {
      // 32: 200.00 from 102 (501.23 -> 301.23).
      expect(accountOf('Alice', 102)).toMatchObject({
        balance: '501.23',
        available: '301.23',
      });
      // 50: 60.00 from 201 (620.57 -> 560.57).
      expect(accountOf('Bob', 201)).toMatchObject({
        balance: '620.57',
        available: '560.57',
      });
      // 56: 33.33 from 203 (150.00 -> 116.67).
      expect(accountOf('Bob', 203)).toMatchObject({
        balance: '150.00',
        available: '116.67',
      });
    });

    it('held rows are listed but never counted in stats: row 22 and 50', () => {
      expect(
        accountOf('Alice', 101).transactions.find((t) => t.id === 22),
      ).toMatchObject({ status: 'HELD', amount: '300.00' });
      expect(
        userStats('Bob').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        ),
      ).toEqual(stat('2026-03', 'USD', '10.00', '489.18', 6));
    });
  });

  describe('refunds are COMPLETED rows in the opposite direction', () => {
    it('8 (199.99 charged) refunded by 9 (50.00), 13 (49.99), 21 (100.00)', () => {
      const alice101 = accountOf('Alice', 101);
      const refunds = alice101.transactions.filter((t) => t.parentId === 8);
      expect(refunds.map((t) => [t.id, t.amount, t.accountToId])).toEqual([
        [9, '50.00', 101],
        [13, '49.99', 101],
        [21, '100.00', 101],
      ]);
      // The three refunds add up to exactly the 199.99 charged by row 8.
      expect(
        refunds
          .reduce((sum, t) => sum.plus(t.amount), new Decimal(0))
          .toFixed(2),
      ).toBe('199.99');
    });

    it('refund 9 is income in 2026-01 (2550.40 = 2500.10 + 0.30 + 50.00)', () => {
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-01' && s.currency === 'USD',
        ),
      ).toEqual(stat('2026-01', 'USD', '2550.40', '265.66', 7));
    });

    it('refund 62 (120.00 back to Charlie) is income, 61 is an expense', () => {
      expect(userStats('Charlie')).toEqual([
        stat('2026-01', 'USD', '1250.00', '77.77', 3),
        stat('2026-02', 'USD', '0.00', '245.00', 2),
        stat('2026-03', 'USD', '120.00', '0.00', 1),
      ]);
    });

    it('refund 52 and re-charge 53 of Bob are both counted, in 2026-04', () => {
      expect(userStats('Bob').find((s) => s.month === '2026-04')).toEqual(
        stat('2026-04', 'USD', '400.00', '400.00', 2),
      );
    });
  });

  describe('transfers between accounts of the same user', () => {
    it('row 6 (101 -> 102, 1000.00) moves balances but is neither income nor expense', () => {
      // 102 holds the 1000.00 (1000.00 + 1.23 - 500.00 = 501.23).
      expect(accountOf('Alice', 102).balance).toBe('501.23');
      // 2026-01 USD stays 7 rows without row 6 (2, 3, 5, 7, 8, 9, 10).
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-01' && s.currency === 'USD',
        )?.count,
      ).toBe(7);
      // At account level 101 sees it as neither income nor expense, too.
      expect(
        accountOf('Alice', 101).monthlyStats.find((s) => s.month === '2026-01'),
      ).toEqual(stat('2026-01', 'USD', '2550.40', '265.66', 7));
    });

    it('row 31 (102 -> 101, 500.00) is internal as well: 2026-03 has no 500.00', () => {
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        )?.income,
      ).toBe('2500.10');
    });

    it('rows 54 and 55 (Bob 202 <-> 203) move balances and no stats', () => {
      // 202: 460.00 + 0.10 + 50.00 - 200.00 - 0.70 = 309.40.
      expect(accountOf('Bob', 202).balance).toBe('309.40');
      // 203: 200.00 - 50.00 = 150.00.
      expect(accountOf('Bob', 203).balance).toBe('150.00');
      // 2026-02 EUR only has the 460.00 deposit from FX Desk (row 44).
      expect(
        userStats('Bob').find(
          (s) => s.month === '2026-02' && s.currency === 'EUR',
        ),
      ).toEqual(stat('2026-02', 'EUR', '460.00', '0.00', 1));
    });
  });

  describe('float traps', () => {
    it('rows 2, 3, 12 (0.10, 0.20, 0.30) are stored and listed exactly', () => {
      const rows = accountOf('Alice', 101).transactions.filter((t) =>
        [2, 3, 12].includes(t.id),
      );
      expect(rows.map((t) => t.amount)).toEqual(['0.10', '0.20', '0.30']);
      const sum = rows.reduce(
        (total, t) => total.plus(t.amount),
        new Decimal(0),
      );
      expect(sum.toFixed(2)).toBe('0.60');
    });

    it('rows 2 and 3 add up to exactly 0.30 inside the 2026-01 income', () => {
      // 2500.10 (row 7) + 0.10 + 0.20 + 50.00 (row 9) = 2550.40, not 2550.4000000000005.
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-01' && s.currency === 'USD',
        )?.income,
      ).toBe('2550.40');
    });

    it('rows 33-35 (19.99 three times) add up to exactly 59.97 and 103 to 972.62', () => {
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-02' && s.currency === 'EUR',
        )?.expense,
      ).toBe('59.97');
      expect(accountOf('Alice', 103).balance).toBe('972.62');
    });

    it('rows 47-49 (0.10 three times) add up to exactly 0.30 in Bob 2026-03 USD', () => {
      // 88.88 (45) + 400.00 (46) + 0.30 = 489.18.
      expect(
        userStats('Bob').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        )?.expense,
      ).toBe('489.18');
    });
  });

  describe('months are cut in UTC', () => {
    it('row 10 (2026-01-31 23:59:59.999 UTC) is January, row 11 (23:30 at -05:00) is February', () => {
      const rows = accountOf('Alice', 101).transactions;
      expect(rows.find((t) => t.id === 10)?.createdAt).toBe(
        '2026-01-31T23:59:59.999Z',
      );
      expect(rows.find((t) => t.id === 11)?.createdAt).toBe(
        '2026-02-01T04:30:00.000Z',
      );
      // January expense: 45.67 (5) + 199.99 (8) + 20.00 (10) = 265.66.
      // February expense: 12.34 (11) + 3 x 33.33 (14-16) + 1100.00 (19) = 1212.33.
      const usd = userStats('Alice').filter((s) => s.currency === 'USD');
      expect(usd.find((s) => s.month === '2026-01')?.expense).toBe('265.66');
      expect(usd.find((s) => s.month === '2026-02')?.expense).toBe('1212.33');
    });

    it('row 12 (2026-02-01 00:00:00 UTC) and row 30 (00:00:01 UTC) are February', () => {
      // February income: 0.30 (12) + 49.99 (13) + 75.25 (18) + 1.23 (30) + 100.00 (21) = 226.77.
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-02' && s.currency === 'USD',
        )?.income,
      ).toBe('226.77');
    });

    it('row 21 (2026-03-01 01:00 at +03:00 = 2026-02-28 22:00 UTC) is February income', () => {
      expect(
        accountOf('Alice', 101).transactions.find((t) => t.id === 21)
          ?.createdAt,
      ).toBe('2026-02-28T22:00:00.000Z');
      // Counted in the 226.77 above; March USD income is only row 28.
      expect(
        userStats('Alice').find(
          (s) => s.month === '2026-03' && s.currency === 'USD',
        )?.income,
      ).toBe('2500.10');
    });

    it('row 45 (2026-02-28 23:59:59.999 at -08:00 = 2026-03-01 07:59 UTC) is a March expense of Bob', () => {
      expect(
        accountOf('Bob', 201).transactions.find((t) => t.id === 45)?.createdAt,
      ).toBe('2026-03-01T07:59:59.999Z');
      // Not in February: Bob 2026-02 USD expense is 75.25 (18) + 500.00 (43).
      expect(
        userStats('Bob').find(
          (s) => s.month === '2026-02' && s.currency === 'USD',
        ),
      ).toEqual(stat('2026-02', 'USD', '125.00', '575.25', 3));
    });

    it('row 58 (2025-12-31 23:00 at -02:00 = 2026-01-01 01:00 UTC) is January income of Charlie', () => {
      expect(
        accountOf('Charlie', 301).transactions.find((t) => t.id === 58)
          ?.createdAt,
      ).toBe('2026-01-01T01:00:00.000Z');
      // Charlie has no 2025-12 month; January income is 1000.00 (58) + 250.00 (41).
      expect(userStats('Charlie').some((s) => s.month === '2025-12')).toBe(
        false,
      );
      expect(userStats('Charlie')[0].income).toBe('1250.00');
    });

    it('row 29 (2026-12-01) is its own month, months without activity are omitted', () => {
      const months = userStats('Alice').map((s) => s.month);
      expect(months).toContain('2026-12');
      expect(months).not.toContain('2026-04');
      expect(months).not.toContain('2026-11');
    });
  });

  describe('currencies are never merged', () => {
    it('Alice 2026-02 has separate EUR and USD rows, ordered by currency', () => {
      expect(userStats('Alice').filter((s) => s.month === '2026-02')).toEqual([
        stat('2026-02', 'EUR', '1012.00', '59.97', 4),
        stat('2026-02', 'USD', '226.77', '1212.33', 10),
      ]);
    });

    it('Bob 2026-02 and 2026-03 have both EUR and USD rows', () => {
      const bob = userStats('Bob');
      expect(
        bob.filter((s) => s.month === '2026-02').map((s) => s.currency),
      ).toEqual(['EUR', 'USD']);
      expect(
        bob.filter((s) => s.month === '2026-03').map((s) => s.currency),
      ).toEqual(['EUR', 'USD']);
      expect(
        bob.find((s) => s.month === '2026-03' && s.currency === 'EUR'),
      ).toEqual(stat('2026-03', 'EUR', '0.10', '0.70', 2));
    });

    it('every (month, currency) pair appears once and the list is sorted', () => {
      for (const user of comparedUsers) {
        const keys = userStats(user.name).map(
          (s) => `${s.month}|${s.currency}`,
        );
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys).toEqual([...keys].sort());
      }
    });
  });

  describe('exact name lookup', () => {
    it.each([
      ['Alice', 1],
      ['alice', 4],
      ['Alice Jr', 10],
    ])('user(name: %s) is id %i', async (name, id) => {
      const result = await gql<{ user: { id: number; name: string } | null }>(
        `query($name: String!) { user(name: $name) { id name } }`,
        { name },
      );
      expect(result.errors).toBeUndefined();
      expect(result.data?.user).toEqual({ id, name });
    });

    it.each(['ALICE', 'Alice ', ' Alice', 'Ali', 'nobody', ''])(
      'user(name: %j) is null',
      async (name) => {
        const result = await gql<{ user: unknown }>(
          `query($name: String!) { user(name: $name) { id } }`,
          { name },
        );
        expect(result.errors).toBeUndefined();
        expect(result.data?.user).toBeNull();
      },
    );

    it('Alice and alice have different accounts', () => {
      expect(loaded.get('Alice')?.accounts.map((a) => a.id)).toEqual([
        101, 102, 103, 104,
      ]);
      expect(loaded.get('alice')?.accounts.map((a) => a.id)).toEqual([401]);
    });
  });

  describe('README query shape', () => {
    const README_QUERY = (name: string): string =>
      `query { user(name: "${name}") { name accounts { currency balance available transactions { amount createdAt } } monthlyStats { month income expense count } } }`;

    interface ReadmeUser {
      name: string;
      accounts: {
        currency: string;
        balance: string;
        available: string;
        transactions: { amount: string; createdAt: string }[];
      }[];
      monthlyStats: {
        month: string;
        income: string;
        expense: string;
        count: number;
      }[];
    }

    it.each([
      ['Alice', 4],
      ['Bob', 3],
      ['Charlie', 2],
    ])('%s: no errors, %i accounts', async (name, accountCount) => {
      const result = await gql<{ user: ReadmeUser | null }>(README_QUERY(name));
      expect(result.errors).toBeUndefined();
      expect(result.data?.user?.name).toBe(name);
      expect(result.data?.user?.accounts).toHaveLength(accountCount);
      for (const account of result.data?.user?.accounts ?? []) {
        expect(account.balance).toMatch(/^-?\d+\.\d{2,4}$/);
        expect(account.available).toMatch(/^-?\d+\.\d{2,4}$/);
        for (const transaction of account.transactions) {
          expect(transaction.amount).toMatch(/^\d+\.\d{2,4}$/);
          expect(Number.isNaN(Date.parse(transaction.createdAt))).toBe(false);
        }
      }
    });

    it('Alice: currencies, amounts and transaction counts per account', async () => {
      const result = await gql<{ user: ReadmeUser }>(README_QUERY('Alice'));
      const summary = result.data?.user.accounts.map((a) => [
        a.currency,
        a.balance,
        a.available,
        a.transactions.length,
      ]);
      expect(summary).toEqual([
        ['USD', '5723.68', '5398.68', 30],
        ['USD', '501.23', '301.23', 4],
        ['EUR', '972.62', '972.62', 8],
        ['GBP', '0.00', '0.00', 0],
      ]);
      expect(result.data?.user.monthlyStats).toHaveLength(7);
    });

    it('Bob and Charlie: balances in the README shape', async () => {
      const bob = await gql<{ user: ReadmeUser }>(README_QUERY('Bob'));
      expect(
        bob.data?.user.accounts.map((a) => [
          a.currency,
          a.balance,
          a.available,
        ]),
      ).toEqual([
        ['USD', '620.57', '560.57'],
        ['EUR', '309.40', '309.40'],
        ['EUR', '150.00', '116.67'],
      ]);
      const charlie = await gql<{ user: ReadmeUser }>(README_QUERY('Charlie'));
      expect(
        charlie.data?.user.accounts.map((a) => [
          a.currency,
          a.balance,
          a.available,
        ]),
      ).toEqual([
        ['USD', '1047.23', '1047.23'],
        ['GBP', '0.00', '0.00'],
      ]);
    });
  });
});

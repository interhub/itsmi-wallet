import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dec,
  deposit,
  ensureAvailable,
  errorCode,
  newKey,
  readAccount,
  transfer,
  withdraw,
  type GqlResult,
} from './helpers.js';

import {
  createFixture,
  removeFixture,
  type AccountOwner,
  type Fixture,
} from './fixtures.js';

let fixture: Fixture;
let walletA: AccountOwner;
let walletB: AccountOwner;
beforeAll(async () => {
  fixture = await createFixture('concurrency');
  walletA = fixture.usdA;
  walletB = fixture.usdB;
});

afterAll(async () => {
  await removeFixture(fixture);
});

const ROUNDS = 5;
const TRANSFERS_PER_DIRECTION = 20;
const REQUIRE_TWO_REPLICAS = process.env.REQUIRE_TWO_REPLICAS !== '0';

function outcomeCodes(results: GqlResult<unknown>[]): string[] {
  return results.map((result) => errorCode(result) ?? 'OK').sort();
}

describe('concurrent spending of the same money', () => {
  it(`double spend: two simultaneous withdrawals of (available - 0.01), ${ROUNDS} rounds`, async () => {
    const servedBy = new Set<string>();
    const racingPairs: string[] = [];

    for (let round = 1; round <= ROUNDS; round += 1) {
      const funded = await deposit(walletA.accountId, '100.00', newKey());
      expect(funded.errors).toBeUndefined();
      if (funded.servedBy) {
        servedBy.add(funded.servedBy);
      }

      const state = await readAccount(walletA);
      const amount = dec(state.available).minus('0.01').toFixed(2);

      const results = await Promise.all([
        withdraw(walletA.accountId, amount, newKey()),
        withdraw(walletA.accountId, amount, newKey()),
      ]);

      expect(outcomeCodes(results), `round ${round}`).toEqual([
        'INSUFFICIENT_FUNDS',
        'OK',
      ]);
      for (const result of results) {
        if (result.servedBy) {
          servedBy.add(result.servedBy);
        }
      }
      racingPairs.push(results.map((result) => result.servedBy).join('+'));

      const after = await readAccount(walletA);
      expect(after.available, `round ${round}`).toBe('0.01');
      expect(dec(after.available).greaterThanOrEqualTo(0)).toBe(true);
      expect(after.balance, `round ${round}`).toBe('0.01');
    }

    console.info(`served-by of racing withdrawals: ${racingPairs.join(', ')}`);
    if (REQUIRE_TWO_REPLICAS) {
      expect([...servedBy].sort()).toHaveLength(2);
    }
  });

  it('a withdrawal and a transfer racing for the same money: exactly one passes', async () => {
    await ensureAvailable(walletA, '30.00');
    const state = await readAccount(walletA);
    const amount = dec(state.available).minus('0.01').toFixed(2);
    const charlotteBefore = await readAccount(walletB);

    const results = await Promise.all([
      withdraw(walletA.accountId, amount),
      transfer(walletA.accountId, walletB.accountId, amount),
    ]);

    expect(outcomeCodes(results)).toEqual(['INSUFFICIENT_FUNDS', 'OK']);
    const after = await readAccount(walletA);
    expect(after.available).toBe('0.01');
    const charlotteAfter = await readAccount(walletB);
    const received = dec(charlotteAfter.balance).minus(charlotteBefore.balance);
    // results[1] is the transfer: the money arrives only if it won the race.
    expect(received.toFixed(2)).toBe(results[1].errors ? '0.00' : amount);
  });

  it('many parallel withdrawals: only as many pass as the money covers', async () => {
    const state = await readAccount(walletA);
    if (dec(state.available).greaterThan(0)) {
      expect(
        (await withdraw(walletA.accountId, state.available)).errors,
      ).toBeUndefined();
    }
    expect((await deposit(walletA.accountId, '35.00')).errors).toBeUndefined();
    expect((await readAccount(walletA)).available).toBe('35.00');

    const results = await Promise.all(
      Array.from({ length: 12 }, () => withdraw(walletA.accountId, '10.00')),
    );

    const codes = outcomeCodes(results);
    expect(codes.filter((code) => code === 'OK')).toHaveLength(3);
    expect(codes.filter((code) => code === 'INSUFFICIENT_FUNDS')).toHaveLength(
      9,
    );
    expect((await readAccount(walletA)).available).toBe('5.00');
  });
});

describe('concurrent transfers', () => {
  it(`${TRANSFERS_PER_DIRECTION} + ${TRANSFERS_PER_DIRECTION} opposite transfers: no errors, no deadlock, nothing lost`, async () => {
    expect((await deposit(walletA.accountId, '50.00')).errors).toBeUndefined();
    expect((await deposit(walletB.accountId, '50.00')).errors).toBeUndefined();
    const before = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };
    const total = dec(before.jr.balance).plus(before.charlotte.balance);

    const forward = Array.from({ length: TRANSFERS_PER_DIRECTION }, () =>
      transfer(walletA.accountId, walletB.accountId, '1.00'),
    );
    const backward = Array.from({ length: TRANSFERS_PER_DIRECTION }, () =>
      transfer(walletB.accountId, walletA.accountId, '1.00'),
    );
    const results = await Promise.all([...forward, ...backward]);

    for (const result of results) {
      expect(result.errors).toBeUndefined();
    }
    const ids = results.map((result) => result.data?.transfer.id);
    expect(new Set(ids).size).toBe(TRANSFERS_PER_DIRECTION * 2);

    const after = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };
    expect(dec(after.jr.balance).plus(after.charlotte.balance).toFixed(2)).toBe(
      total.toFixed(2),
    );
    expect(after.jr.balance).toBe(before.jr.balance);
    expect(after.charlotte.balance).toBe(before.charlotte.balance);
  });

  it('one-sided burst: 20 transfers of 1.00 move exactly 20.00 and the total is unchanged', async () => {
    await ensureAvailable(walletA, '40.00');
    const before = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };

    const results = await Promise.all(
      Array.from({ length: TRANSFERS_PER_DIRECTION }, () =>
        transfer(walletA.accountId, walletB.accountId, '1.00'),
      ),
    );

    for (const result of results) {
      expect(result.errors).toBeUndefined();
    }
    const after = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };
    expect(dec(before.jr.balance).minus(after.jr.balance).toFixed(2)).toBe(
      '20.00',
    );
    expect(
      dec(after.charlotte.balance).minus(before.charlotte.balance).toFixed(2),
    ).toBe('20.00');
  });

  it('double spend with transfers: two simultaneous transfers of (available - 0.01), exactly one passes', async () => {
    await ensureAvailable(walletA, '50.00');
    const before = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };
    const amount = dec(before.jr.available).minus('0.01').toFixed(2);

    const results = await Promise.all([
      transfer(walletA.accountId, walletB.accountId, amount),
      transfer(walletA.accountId, walletB.accountId, amount),
    ]);

    expect(outcomeCodes(results)).toEqual(['INSUFFICIENT_FUNDS', 'OK']);
    const after = {
      jr: await readAccount(walletA),
      charlotte: await readAccount(walletB),
    };
    expect(after.jr.available).toBe('0.01');
    expect(
      dec(after.charlotte.balance).minus(before.charlotte.balance).toFixed(2),
    ).toBe(amount);
  });
});

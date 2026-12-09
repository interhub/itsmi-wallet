import { describe, expect, it } from 'vitest';
import {
  ALICE_JR,
  CHARLOTTE,
  dec,
  delta,
  deposit,
  ensureAvailable,
  errorCode,
  newKey,
  readAccount,
  transactionIds,
  transfer,
  withdraw,
} from './helpers.js';

const CONCURRENT_REQUESTS = 10;

describe('deposit idempotency', () => {
  it('repeating the same key and data returns the same transaction and moves money once', async () => {
    const before = await readAccount(ALICE_JR);
    const key = newKey();

    const first = await deposit(ALICE_JR.accountId, '7.00', key);
    const second = await deposit(ALICE_JR.accountId, '7.00', key);
    const third = await deposit(ALICE_JR.accountId, '7', key);

    expect(first.errors).toBeUndefined();
    expect(second.errors).toBeUndefined();
    expect(third.errors).toBeUndefined();
    expect(second.data?.deposit).toEqual(first.data?.deposit);
    expect(third.data?.deposit).toEqual(first.data?.deposit);

    const after = await readAccount(ALICE_JR);
    expect(delta(before.balance, after.balance)).toBe('7.00');
    const ids = await transactionIds(ALICE_JR);
    expect(ids.filter((id) => id === first.data?.deposit.id)).toHaveLength(1);
  });

  it('the same key with a different amount is IDEMPOTENCY_KEY_REUSED and moves nothing', async () => {
    const key = newKey();
    const first = await deposit(ALICE_JR.accountId, '3.00', key);
    expect(first.errors).toBeUndefined();
    const before = await readAccount(ALICE_JR);

    const reused = await deposit(ALICE_JR.accountId, '3.01', key);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(reused.data).toBeNull();

    const after = await readAccount(ALICE_JR);
    expect(after.balance).toBe(before.balance);
  });

  it('the same key for a different account is IDEMPOTENCY_KEY_REUSED', async () => {
    const key = newKey();
    expect(
      (await deposit(ALICE_JR.accountId, '2.00', key)).errors,
    ).toBeUndefined();
    const before = await readAccount(CHARLOTTE);

    const reused = await deposit(CHARLOTTE.accountId, '2.00', key);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');

    expect((await readAccount(CHARLOTTE)).balance).toBe(before.balance);
  });

  it('the same key for a different operation is IDEMPOTENCY_KEY_REUSED', async () => {
    const key = newKey();
    expect(
      (await deposit(ALICE_JR.accountId, '2.00', key)).errors,
    ).toBeUndefined();
    const before = await readAccount(ALICE_JR);

    const reused = await withdraw(ALICE_JR.accountId, '2.00', key);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');

    expect((await readAccount(ALICE_JR)).balance).toBe(before.balance);
  });

  it('concurrent identical requests with one key create exactly one transaction', async () => {
    const before = await readAccount(ALICE_JR);
    const idsBefore = await transactionIds(ALICE_JR);
    const key = newKey();

    const results = await Promise.all(
      Array.from({ length: CONCURRENT_REQUESTS }, () =>
        deposit(ALICE_JR.accountId, '4.00', key),
      ),
    );

    for (const result of results) {
      expect(result.errors).toBeUndefined();
    }
    const ids = new Set(results.map((result) => result.data?.deposit.id));
    expect(ids.size).toBe(1);

    const after = await readAccount(ALICE_JR);
    expect(delta(before.balance, after.balance)).toBe('4.00');
    const idsAfter = await transactionIds(ALICE_JR);
    expect(idsAfter.length - idsBefore.length).toBe(1);
  });

  it('concurrent requests with one key but different accounts: the first stored request wins, the other account is REUSED', async () => {
    const key = newKey();
    const before = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };

    const results = await Promise.all([
      deposit(ALICE_JR.accountId, '1.00', key),
      deposit(CHARLOTTE.accountId, '1.00', key),
      deposit(ALICE_JR.accountId, '1.00', key),
      deposit(CHARLOTTE.accountId, '1.00', key),
    ]);

    const failures = results.filter((result) => result.errors);
    for (const failure of failures) {
      expect(errorCode(failure)).toBe('IDEMPOTENCY_KEY_REUSED');
    }
    expect(failures.length).toBe(2);

    const after = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };
    const moved = dec(delta(before.jr.balance, after.jr.balance)).plus(
      delta(before.charlotte.balance, after.charlotte.balance),
    );
    expect(moved.toFixed(2)).toBe('1.00');
  });

  it('a rejected invalid request does not store its key', async () => {
    const key = newKey();
    const rejected = await deposit(ALICE_JR.accountId, '0', key);
    expect(errorCode(rejected)).toBe('INVALID_AMOUNT');

    const accepted = await deposit(ALICE_JR.accountId, '1.00', key);
    expect(accepted.errors).toBeUndefined();
  });
});

describe('withdraw idempotency', () => {
  it('repeating the same key moves money once', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    const before = await readAccount(ALICE_JR);
    const key = newKey();

    const first = await withdraw(ALICE_JR.accountId, '5.00', key);
    const second = await withdraw(ALICE_JR.accountId, '5.00', key);

    expect(first.errors).toBeUndefined();
    expect(second.data?.withdraw).toEqual(first.data?.withdraw);
    const after = await readAccount(ALICE_JR);
    expect(delta(before.balance, after.balance)).toBe('-5.00');
  });

  it('a replay still succeeds when the funds are gone, and moves nothing', async () => {
    await ensureAvailable(ALICE_JR, '10.00');
    const drainKey = newKey();
    const state = await readAccount(ALICE_JR);
    const first = await withdraw(ALICE_JR.accountId, state.available, drainKey);
    expect(first.errors).toBeUndefined();
    const drained = await readAccount(ALICE_JR);
    expect(drained.available).toBe('0.00');

    const replay = await withdraw(
      ALICE_JR.accountId,
      state.available,
      drainKey,
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data?.withdraw).toEqual(first.data?.withdraw);
    expect((await readAccount(ALICE_JR)).balance).toBe(drained.balance);
  });

  it('the same key with a different amount is IDEMPOTENCY_KEY_REUSED', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    const key = newKey();
    expect(
      (await withdraw(ALICE_JR.accountId, '5.00', key)).errors,
    ).toBeUndefined();
    const before = await readAccount(ALICE_JR);

    const reused = await withdraw(ALICE_JR.accountId, '5.01', key);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await readAccount(ALICE_JR)).balance).toBe(before.balance);
  });

  it('the same key for a different account is IDEMPOTENCY_KEY_REUSED', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    await ensureAvailable(CHARLOTTE, '20.00');
    const key = newKey();
    expect(
      (await withdraw(ALICE_JR.accountId, '1.00', key)).errors,
    ).toBeUndefined();
    const before = await readAccount(CHARLOTTE);

    const reused = await withdraw(CHARLOTTE.accountId, '1.00', key);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await readAccount(CHARLOTTE)).balance).toBe(before.balance);
  });

  it('concurrent identical requests with one key create exactly one transaction', async () => {
    await ensureAvailable(ALICE_JR, '50.00');
    const before = await readAccount(ALICE_JR);
    const key = newKey();

    const results = await Promise.all(
      Array.from({ length: CONCURRENT_REQUESTS }, () =>
        withdraw(ALICE_JR.accountId, '6.00', key),
      ),
    );

    for (const result of results) {
      expect(result.errors).toBeUndefined();
    }
    expect(new Set(results.map((r) => r.data?.withdraw.id)).size).toBe(1);
    const after = await readAccount(ALICE_JR);
    expect(delta(before.balance, after.balance)).toBe('-6.00');
  });

  it('a rejected INSUFFICIENT_FUNDS request does not store the key: the retry succeeds after a deposit', async () => {
    const key = newKey();
    const state = await readAccount(ALICE_JR);
    const amount = dec(state.available).plus('5.00').toFixed(2);

    const rejected = await withdraw(ALICE_JR.accountId, amount, key);
    expect(errorCode(rejected)).toBe('INSUFFICIENT_FUNDS');
    expect((await readAccount(ALICE_JR)).balance).toBe(state.balance);

    expect((await deposit(ALICE_JR.accountId, '10.00')).errors).toBeUndefined();

    const retried = await withdraw(ALICE_JR.accountId, amount, key);
    expect(retried.errors).toBeUndefined();
    expect(retried.data?.withdraw.amount).toBe(amount);
    const after = await readAccount(ALICE_JR);
    expect(delta(state.balance, after.balance)).toBe(
      dec('10.00').minus(amount).toFixed(2),
    );
  });

  it('the key of a rejected request can be used for a different request', async () => {
    const key = newKey();
    const state = await readAccount(ALICE_JR);
    const tooMuch = dec(state.available).plus('1.00').toFixed(2);
    expect(errorCode(await withdraw(ALICE_JR.accountId, tooMuch, key))).toBe(
      'INSUFFICIENT_FUNDS',
    );

    const other = await deposit(ALICE_JR.accountId, '2.00', key);
    expect(other.errors).toBeUndefined();
  });
});

describe('transfer idempotency', () => {
  it('repeating the same key moves money once', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    const before = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };
    const key = newKey();

    const first = await transfer(
      ALICE_JR.accountId,
      CHARLOTTE.accountId,
      '3.00',
      key,
    );
    const second = await transfer(
      ALICE_JR.accountId,
      CHARLOTTE.accountId,
      '3.00',
      key,
    );

    expect(first.errors).toBeUndefined();
    expect(second.data?.transfer).toEqual(first.data?.transfer);
    const after = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };
    expect(delta(before.jr.balance, after.jr.balance)).toBe('-3.00');
    expect(delta(before.charlotte.balance, after.charlotte.balance)).toBe(
      '3.00',
    );
  });

  it('the same key with a different amount is IDEMPOTENCY_KEY_REUSED', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    const key = newKey();
    expect(
      (await transfer(ALICE_JR.accountId, CHARLOTTE.accountId, '2.00', key))
        .errors,
    ).toBeUndefined();
    const before = await readAccount(ALICE_JR);

    const reused = await transfer(
      ALICE_JR.accountId,
      CHARLOTTE.accountId,
      '2.01',
      key,
    );
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await readAccount(ALICE_JR)).balance).toBe(before.balance);
  });

  it('the same key in the opposite direction is IDEMPOTENCY_KEY_REUSED', async () => {
    await ensureAvailable(ALICE_JR, '20.00');
    await ensureAvailable(CHARLOTTE, '20.00');
    const key = newKey();
    expect(
      (await transfer(ALICE_JR.accountId, CHARLOTTE.accountId, '2.00', key))
        .errors,
    ).toBeUndefined();
    const before = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };

    const reused = await transfer(
      CHARLOTTE.accountId,
      ALICE_JR.accountId,
      '2.00',
      key,
    );
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await readAccount(ALICE_JR)).balance).toBe(before.jr.balance);
    expect((await readAccount(CHARLOTTE)).balance).toBe(
      before.charlotte.balance,
    );
  });

  it('concurrent identical requests with one key create exactly one transaction', async () => {
    await ensureAvailable(ALICE_JR, '50.00');
    const before = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };
    const key = newKey();

    const results = await Promise.all(
      Array.from({ length: CONCURRENT_REQUESTS }, () =>
        transfer(ALICE_JR.accountId, CHARLOTTE.accountId, '4.00', key),
      ),
    );

    for (const result of results) {
      expect(result.errors).toBeUndefined();
    }
    expect(new Set(results.map((r) => r.data?.transfer.id)).size).toBe(1);
    const after = {
      jr: await readAccount(ALICE_JR),
      charlotte: await readAccount(CHARLOTTE),
    };
    expect(delta(before.jr.balance, after.jr.balance)).toBe('-4.00');
    expect(delta(before.charlotte.balance, after.charlotte.balance)).toBe(
      '4.00',
    );
  });

  it('a rejected INSUFFICIENT_FUNDS transfer does not store the key: the retry succeeds after a deposit', async () => {
    const key = newKey();
    const state = await readAccount(ALICE_JR);
    const amount = dec(state.available).plus('5.00').toFixed(2);

    const rejected = await transfer(
      ALICE_JR.accountId,
      CHARLOTTE.accountId,
      amount,
      key,
    );
    expect(errorCode(rejected)).toBe('INSUFFICIENT_FUNDS');

    expect((await deposit(ALICE_JR.accountId, '10.00')).errors).toBeUndefined();
    const charlotteBefore = await readAccount(CHARLOTTE);

    const retried = await transfer(
      ALICE_JR.accountId,
      CHARLOTTE.accountId,
      amount,
      key,
    );
    expect(retried.errors).toBeUndefined();
    const charlotteAfter = await readAccount(CHARLOTTE);
    expect(delta(charlotteBefore.balance, charlotteAfter.balance)).toBe(amount);
  });
});

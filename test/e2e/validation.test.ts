import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dec,
  delta,
  deposit,
  ensureAvailable,
  errorCode,
  gql,
  newKey,
  readAccount,
  transactionIds,
  transfer,
  withdraw,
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
let walletEur: AccountOwner;
beforeAll(async () => {
  fixture = await createFixture('validation');
  walletA = fixture.usdA;
  walletB = fixture.usdB;
  walletEur = fixture.eurC;
});

afterAll(async () => {
  await removeFixture(fixture);
});

const ALICE_101 = { userName: 'Alice', accountId: 101 } as const;
const ALICE_102 = { userName: 'Alice', accountId: 102 } as const;

const BAD_AMOUNTS = ['0', '-5', '1.234', 'abc'];

describe('INVALID_AMOUNT', () => {
  it.each(BAD_AMOUNTS)('deposit of %j is rejected', async (amount) => {
    const result = await deposit(walletA.accountId, amount);
    expect(errorCode(result)).toBe('INVALID_AMOUNT');
    expect(result.data).toBeNull();
  });

  it.each(BAD_AMOUNTS)('withdraw of %j is rejected', async (amount) => {
    const result = await withdraw(walletA.accountId, amount);
    expect(errorCode(result)).toBe('INVALID_AMOUNT');
  });

  it.each(BAD_AMOUNTS)('transfer of %j is rejected', async (amount) => {
    const result = await transfer(walletA.accountId, walletB.accountId, amount);
    expect(errorCode(result)).toBe('INVALID_AMOUNT');
  });

  it.each([
    '',
    '1e3',
    ' 1',
    '1 ',
    '.5',
    '5.',
    '0.00',
    '1,5',
    '12345678901234567',
  ])('deposit of %j is rejected', async (amount) => {
    expect(errorCode(await deposit(walletA.accountId, amount))).toBe(
      'INVALID_AMOUNT',
    );
  });

  it('rejected amounts change no balance and create no transaction', async () => {
    const before = await readAccount(walletA);
    const idsBefore = await transactionIds(walletA);
    for (const amount of BAD_AMOUNTS) {
      await deposit(walletA.accountId, amount);
      await withdraw(walletA.accountId, amount);
      await transfer(walletA.accountId, walletB.accountId, amount);
    }
    expect(await readAccount(walletA)).toEqual(before);
    expect(await transactionIds(walletA)).toEqual(idsBefore);
  });
});

describe('request shape', () => {
  it('a mutation without idempotencyKey is rejected by the schema and moves nothing', async () => {
    const before = await readAccount(walletA);
    const result = await gql(
      `mutation { deposit(accountId: ${walletA.accountId}, amount: "1.00") { id } }`,
    );
    expect(result.errors?.length).toBeGreaterThan(0);
    expect(result.data).toBeNull();
    expect(await readAccount(walletA)).toEqual(before);
  });

  it('an empty idempotency key is rejected and moves nothing', async () => {
    const before = await readAccount(walletA);
    const result = await deposit(walletA.accountId, '1.00', '');
    expect(errorCode(result)).toBe('INVALID_IDEMPOTENCY_KEY');
    expect(await readAccount(walletA)).toEqual(before);
  });

  it('a 129 character idempotency key is rejected, 128 is accepted', async () => {
    expect(
      errorCode(await deposit(walletA.accountId, '1.00', 'k'.repeat(129))),
    ).toBe('INVALID_IDEMPOTENCY_KEY');
    const accepted = await deposit(
      walletA.accountId,
      '1.00',
      newKey().padEnd(128, 'x'),
    );
    expect(accepted.errors).toBeUndefined();
  });
});

describe('transfer rules', () => {
  it('SAME_ACCOUNT when source and destination are equal', async () => {
    const before = await readAccount(walletA);
    const result = await transfer(walletA.accountId, walletA.accountId, '1.00');
    expect(errorCode(result)).toBe('SAME_ACCOUNT');
    expect(await readAccount(walletA)).toEqual(before);
  });

  it('CURRENCY_MISMATCH for a USD account -> an EUR account, both balances unchanged', async () => {
    const jrBefore = await readAccount(walletA);
    const eurBefore = await readAccount(walletEur);
    expect(jrBefore.currency).toBe('USD');
    expect(eurBefore.currency).toBe('EUR');

    const result = await transfer(
      walletA.accountId,
      walletEur.accountId,
      '1.00',
    );
    expect(errorCode(result)).toBe('CURRENCY_MISMATCH');

    expect(await readAccount(walletA)).toEqual(jrBefore);
    expect(await readAccount(walletEur)).toEqual(eurBefore);
  });

  it('CURRENCY_MISMATCH in the other direction an EUR account -> a USD account', async () => {
    const jrBefore = await readAccount(walletA);
    const eurBefore = await readAccount(walletEur);

    const result = await transfer(
      walletEur.accountId,
      walletA.accountId,
      '1.00',
    );
    expect(errorCode(result)).toBe('CURRENCY_MISMATCH');

    expect(await readAccount(walletA)).toEqual(jrBefore);
    expect(await readAccount(walletEur)).toEqual(eurBefore);
  });
});

describe('ACCOUNT_NOT_FOUND', () => {
  const MISSING = 999999;

  it('deposit to a missing account', async () => {
    expect(errorCode(await deposit(MISSING, '1.00'))).toBe('ACCOUNT_NOT_FOUND');
  });

  it('withdraw from a missing account', async () => {
    expect(errorCode(await withdraw(MISSING, '1.00'))).toBe(
      'ACCOUNT_NOT_FOUND',
    );
  });

  it('transfer to a missing account leaves the source unchanged', async () => {
    const before = await readAccount(walletA);
    expect(errorCode(await transfer(walletA.accountId, MISSING, '1.00'))).toBe(
      'ACCOUNT_NOT_FOUND',
    );
    expect(await readAccount(walletA)).toEqual(before);
  });

  it('transfer from a missing account leaves the destination unchanged', async () => {
    const before = await readAccount(walletA);
    expect(errorCode(await transfer(MISSING, walletA.accountId, '1.00'))).toBe(
      'ACCOUNT_NOT_FOUND',
    );
    expect(await readAccount(walletA)).toEqual(before);
  });
});

describe('INSUFFICIENT_FUNDS', () => {
  it('withdrawing more than available fails and leaves balances and ledger unchanged', async () => {
    const before = await readAccount(walletA);
    const idsBefore = await transactionIds(walletA);
    const tooMuch = dec(before.available).plus('0.01').toFixed(2);

    const result = await withdraw(walletA.accountId, tooMuch);
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');

    expect(await readAccount(walletA)).toEqual(before);
    expect(await transactionIds(walletA)).toEqual(idsBefore);
  });

  it('transferring more than available fails and changes neither account', async () => {
    const jrBefore = await readAccount(walletA);
    const charlotteBefore = await readAccount(walletB);
    const tooMuch = dec(jrBefore.available).plus('0.01').toFixed(2);

    const result = await transfer(
      walletA.accountId,
      walletB.accountId,
      tooMuch,
    );
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');

    expect(await readAccount(walletA)).toEqual(jrBefore);
    expect(await readAccount(walletB)).toEqual(charlotteBefore);
  });

  it('a huge amount (16 integer digits) is INSUFFICIENT_FUNDS, not an overflow', async () => {
    const result = await withdraw(walletA.accountId, '9999999999999999.99');
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');
  });
});

describe('HELD funds cannot be spent', () => {
  it('account 101 has active holds: available is below balance', async () => {
    const account = await readAccount(ALICE_101);
    expect(dec(account.available).lessThan(dec(account.balance))).toBe(true);
  });

  it('withdrawing available + 0.01 from 101 fails', async () => {
    const before = await readAccount(ALICE_101);
    const amount = dec(before.available).plus('0.01').toFixed(2);

    expect(errorCode(await withdraw(101, amount))).toBe('INSUFFICIENT_FUNDS');
    expect(await readAccount(ALICE_101)).toEqual(before);
  });

  it('withdrawing the whole balance of 101 fails because part of it is held', async () => {
    const before = await readAccount(ALICE_101);
    expect(errorCode(await withdraw(101, before.balance))).toBe(
      'INSUFFICIENT_FUNDS',
    );
    expect(await readAccount(ALICE_101)).toEqual(before);
  });

  it('transferring available + 0.01 from 101 to 102 fails', async () => {
    const before101 = await readAccount(ALICE_101);
    const before102 = await readAccount(ALICE_102);
    const amount = dec(before101.available).plus('0.01').toFixed(2);

    expect(errorCode(await transfer(101, 102, amount))).toBe(
      'INSUFFICIENT_FUNDS',
    );
    expect(await readAccount(ALICE_101)).toEqual(before101);
    expect(await readAccount(ALICE_102)).toEqual(before102);
  });

  it('account 102 holds 200.00: its whole balance cannot be withdrawn', async () => {
    const before = await readAccount(ALICE_102);
    expect(dec(before.balance).minus(before.available).toFixed(2)).toBe(
      '200.00',
    );
    expect(errorCode(await withdraw(102, before.balance))).toBe(
      'INSUFFICIENT_FUNDS',
    );
    expect(await readAccount(ALICE_102)).toEqual(before);
  });
});

describe('decimal precision', () => {
  it('deposits of 0.10, 0.20 and 0.30 add up to exactly 0.60', async () => {
    const before = await readAccount(walletA);
    for (const amount of ['0.10', '0.20', '0.30']) {
      const result = await deposit(walletA.accountId, amount);
      expect(result.errors).toBeUndefined();
      expect(result.data?.deposit.amount).toBe(amount);
    }
    const after = await readAccount(walletA);
    expect(delta(before.balance, after.balance)).toBe('0.60');
    expect(delta(before.available, after.available)).toBe('0.60');
  });

  it('0.10 followed by two deposits of 0.20 gives exactly 0.50', async () => {
    const before = await readAccount(walletA);
    for (const amount of ['0.10', '0.20', '0.20']) {
      expect((await deposit(walletA.accountId, amount)).errors).toBeUndefined();
    }
    const after = await readAccount(walletA);
    expect(delta(before.balance, after.balance)).toBe('0.50');
  });

  it('ten deposits of 0.10 give exactly 1.00', async () => {
    const before = await readAccount(walletA);
    for (let index = 0; index < 10; index += 1) {
      expect((await deposit(walletA.accountId, '0.10')).errors).toBeUndefined();
    }
    const after = await readAccount(walletA);
    expect(delta(before.balance, after.balance)).toBe('1.00');
  });

  it('three deposits of 19.99 give exactly 59.97', async () => {
    const before = await readAccount(walletA);
    for (let index = 0; index < 3; index += 1) {
      expect(
        (await deposit(walletA.accountId, '19.99')).errors,
      ).toBeUndefined();
    }
    const after = await readAccount(walletA);
    expect(delta(before.balance, after.balance)).toBe('59.97');
  });

  it('amounts are echoed with two fraction digits', async () => {
    const cases: [string, string][] = [
      ['100.3', '100.30'],
      ['5', '5.00'],
      ['0.01', '0.01'],
    ];
    for (const [input, expected] of cases) {
      const result = await deposit(walletA.accountId, input);
      expect(result.data?.deposit.amount).toBe(expected);
    }
  });

  it('a new transaction is COMPLETED, typed and timestamped in UTC', async () => {
    await ensureAvailable(walletA, '5.00');
    const result = await deposit(walletA.accountId, '1.00');
    expect(result.data?.deposit).toMatchObject({
      accountFromId: null,
      accountToId: walletA.accountId,
      amount: '1.00',
      status: 'COMPLETED',
      parentId: null,
      type: 'DEPOSIT',
    });
    expect(result.data?.deposit.createdAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    const withdrawn = await withdraw(walletA.accountId, '1.00');
    expect(withdrawn.data?.withdraw).toMatchObject({
      accountFromId: walletA.accountId,
      accountToId: null,
      type: 'WITHDRAWAL',
    });
    const moved = await transfer(walletA.accountId, walletB.accountId, '1.00');
    expect(moved.data?.transfer).toMatchObject({
      accountFromId: walletA.accountId,
      accountToId: walletB.accountId,
      type: 'TRANSFER',
    });
  });
});

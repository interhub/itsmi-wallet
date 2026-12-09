import { describe, expect, it } from 'vitest';
import { scalar } from './fixtures.js';

/**
 * Runs after every other end-to-end file (see last-file-sequencer.ts). The
 * tests work on their own users and accounts and delete them afterwards, so
 * the seed must be exactly as the migration created it.
 */

// Seed fingerprint: md5 of all transaction rows of a pristine database.
const SEED_TRANSACTIONS_MD5 = 'b4d0a15084d3b65e3e0e27b6647c9646';

const FINGERPRINT_SQL = `SELECT md5(string_agg(id||':'||amount::text||':'||status||':'||coalesce(account_from,0)||':'||coalesce(account_to,0)||':'||coalesce(parent_id,0), ',' ORDER BY id)) FROM transactions`;

describe('the seed data is untouched after the end-to-end run', () => {
  it.each([
    ['users', 10],
    ['accounts', 19],
    ['transactions', 70],
    ['idempotency_keys', 0],
  ])('table %s has %i rows', async (table, expected) => {
    const count = await scalar(`SELECT count(*) FROM ${table}`);
    expect(
      Number(count),
      `${table} must hold only seed rows: a test left rows behind`,
    ).toBe(expected);
  });

  it('every transaction row is identical to the seed', async () => {
    expect(await scalar(FINGERPRINT_SQL)).toBe(SEED_TRANSACTIONS_MD5);
  });

  it('no test user or account is left', async () => {
    expect(
      Number(
        await scalar(`SELECT count(*) FROM users WHERE name LIKE 'e2e-%'`),
      ),
    ).toBe(0);
  });
});

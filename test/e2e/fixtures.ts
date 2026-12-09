import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../..');
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const PSQL_ARGUMENTS = [
  'compose',
  'exec',
  '-T',
  'db',
  'psql',
  '-U',
  'postgres',
  '-v',
  'ON_ERROR_STOP=1',
  '-At',
];

/** Rows of one query, every value as text. */
type Row = string[];

/** The owner of one account, in the shape the `readAccount` helper takes. */
export interface AccountOwner {
  userName: string;
  accountId: number;
}

/** Users and accounts that exist only for the duration of one test file. */
export interface Fixture {
  userIds: number[];
  accountIds: number[];
  /** USD account of the first test user. */
  usdA: AccountOwner;
  /** USD account of the second test user, so A -> B counts as income and expense. */
  usdB: AccountOwner;
  /** EUR account of the first test user. */
  eurC: AccountOwner;
}

function runWithDockerCompose(sql: string): Row[] {
  let output: string;
  try {
    output = execFileSync('docker', [...PSQL_ARGUMENTS, '-c', sql], {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot reach the database of the running stack with "docker compose exec db psql" in ${REPOSITORY_ROOT}. ` +
        `Start the stack with "make up background=yes" or set TEST_DATABASE_URL. ${reason}`,
    );
  }
  return output
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split('|'));
}

async function runWithPg(url: string, sql: string): Promise<Row[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // A text query may hold several statements; the last result is returned.
    const results = (await client.query({
      text: sql,
      rowMode: 'array',
    })) as unknown as pg.QueryArrayResult | pg.QueryArrayResult[];
    const last = Array.isArray(results) ? results[results.length - 1] : results;
    return last.rows.map((row) =>
      row.map((value) => (value === null ? '' : String(value))),
    );
  } finally {
    await client.end();
  }
}

/** Runs SQL against the database of the stack. Several statements run as one transaction. */
export async function runSql(sql: string): Promise<Row[]> {
  return DATABASE_URL
    ? runWithPg(DATABASE_URL, sql)
    : runWithDockerCompose(sql);
}

/** Runs a query that returns one value and returns that value. */
export async function scalar(sql: string): Promise<string> {
  const rows = await runSql(sql);
  const value = rows[0]?.[0];
  if (rows.length !== 1 || value === undefined) {
    throw new Error(`Expected one value, got ${rows.length} rows for: ${sql}`);
  }
  return value;
}

function integers(row: Row | undefined, count: number): number[] {
  const values = (row ?? []).map(Number);
  if (
    values.length !== count ||
    values.some((value) => !Number.isInteger(value))
  ) {
    throw new Error(`Unexpected fixture ids: ${JSON.stringify(row)}`);
  }
  return values;
}

/** Creates two users and three new accounts with sequence-generated ids. */
export async function createFixture(prefix: string): Promise<Fixture> {
  const safePrefix = prefix.replace(/[^a-z0-9-]/gi, '');
  const suffix = randomBytes(4).toString('hex');
  const nameA = `e2e-${safePrefix}-${suffix}-a`;
  const nameB = `e2e-${safePrefix}-${suffix}-b`;
  const rows = await runSql(
    `WITH user_a AS (INSERT INTO users (name) VALUES ('${nameA}') RETURNING id),
          user_b AS (INSERT INTO users (name) VALUES ('${nameB}') RETURNING id),
          usd_a AS (INSERT INTO accounts (user_id, currency) SELECT id, 'USD' FROM user_a RETURNING id),
          usd_b AS (INSERT INTO accounts (user_id, currency) SELECT id, 'USD' FROM user_b RETURNING id),
          eur_c AS (INSERT INTO accounts (user_id, currency) SELECT id, 'EUR' FROM user_a RETURNING id)
     SELECT (SELECT id FROM user_a), (SELECT id FROM user_b),
            (SELECT id FROM usd_a), (SELECT id FROM usd_b), (SELECT id FROM eur_c)`,
  );
  const [userA, userB, usdA, usdB, eurC] = integers(rows[0], 5);
  return {
    userIds: [userA, userB],
    accountIds: [usdA, usdB, eurC],
    usdA: { userName: nameA, accountId: usdA },
    usdB: { userName: nameB, accountId: usdB },
    eurC: { userName: nameA, accountId: eurC },
  };
}

/** Deletes everything the fixture and the tests created, children before parents. */
export async function removeFixture(fixture: Fixture): Promise<void> {
  const accounts = fixture.accountIds.join(', ');
  const users = fixture.userIds.join(', ');
  await runSql(
    `CREATE TEMP TABLE fixture_rows ON COMMIT DROP AS
       WITH RECURSIVE touched AS (
         SELECT id FROM transactions WHERE account_from IN (${accounts}) OR account_to IN (${accounts})
         UNION
         SELECT child.id FROM transactions child JOIN touched ON child.parent_id = touched.id
       ) SELECT id FROM touched;
     DELETE FROM idempotency_keys WHERE transaction_id IN (SELECT id FROM fixture_rows);
     UPDATE transactions SET parent_id = NULL WHERE id IN (SELECT id FROM fixture_rows);
     DELETE FROM transactions WHERE id IN (SELECT id FROM fixture_rows);
     DELETE FROM accounts WHERE id IN (${accounts});
     DELETE FROM users WHERE id IN (${users});`,
  );
}

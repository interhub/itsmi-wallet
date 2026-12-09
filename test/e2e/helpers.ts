import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

/** Accounts that the mutation tests are allowed to change. */
export const ALICE_JR = { userName: 'Alice Jr', accountId: 1001 } as const;
export const CHARLOTTE = { userName: 'Charlotte', accountId: 501 } as const;

export interface GraphQLErrorBody {
  message: string;
  extensions?: { code?: string };
}

export interface GqlResult<T> {
  data: T | null;
  errors: GraphQLErrorBody[] | undefined;
  servedBy: string | null;
}

interface GraphQLResponseBody<T> {
  data?: T | null;
  errors?: GraphQLErrorBody[];
}

export async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GqlResult<T>> {
  const response = await fetch(`${BASE_URL}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as GraphQLResponseBody<T>;
  return {
    data: body.data ?? null,
    errors: body.errors,
    servedBy: response.headers.get('x-served-by'),
  };
}

export function errorCode(result: GqlResult<unknown>): string | undefined {
  return result.errors?.[0]?.extensions?.code;
}

export function newKey(): string {
  return randomUUID();
}

export interface TransactionView {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: string;
  status: string;
  parentId: number | null;
  createdAt: string;
  type: string;
}

const TRANSACTION_FIELDS =
  'id accountFromId accountToId amount status parentId createdAt type';

export function deposit(
  accountId: number,
  amount: string,
  idempotencyKey: string = newKey(),
): Promise<GqlResult<{ deposit: TransactionView }>> {
  return gql(
    `mutation($accountId: Int!, $amount: String!, $key: String!) {
       deposit(accountId: $accountId, amount: $amount, idempotencyKey: $key) { ${TRANSACTION_FIELDS} }
     }`,
    { accountId, amount, key: idempotencyKey },
  );
}

export function withdraw(
  accountId: number,
  amount: string,
  idempotencyKey: string = newKey(),
): Promise<GqlResult<{ withdraw: TransactionView }>> {
  return gql(
    `mutation($accountId: Int!, $amount: String!, $key: String!) {
       withdraw(accountId: $accountId, amount: $amount, idempotencyKey: $key) { ${TRANSACTION_FIELDS} }
     }`,
    { accountId, amount, key: idempotencyKey },
  );
}

export function transfer(
  fromAccountId: number,
  toAccountId: number,
  amount: string,
  idempotencyKey: string = newKey(),
): Promise<GqlResult<{ transfer: TransactionView }>> {
  return gql(
    `mutation($from: Int!, $to: Int!, $amount: String!, $key: String!) {
       transfer(fromAccountId: $from, toAccountId: $to, amount: $amount, idempotencyKey: $key) { ${TRANSACTION_FIELDS} }
     }`,
    { from: fromAccountId, to: toAccountId, amount, key: idempotencyKey },
  );
}

export interface AccountState {
  id: number;
  currency: string;
  balance: string;
  available: string;
}

interface UserAccountsData {
  user: { accounts: AccountState[] } | null;
}

/** Reads one account's balance and available funds through the `user` query. */
export async function readAccount(owner: {
  userName: string;
  accountId: number;
}): Promise<AccountState> {
  const result = await gql<UserAccountsData>(
    `query($name: String!) { user(name: $name) { accounts { id currency balance available } } }`,
    { name: owner.userName },
  );
  if (result.errors || !result.data?.user) {
    throw new Error(`Cannot read user ${owner.userName}`);
  }
  const account = result.data.user.accounts.find(
    (candidate) => candidate.id === owner.accountId,
  );
  if (!account) {
    throw new Error(`Account ${owner.accountId} not found`);
  }
  return account;
}

export function dec(value: string): Decimal {
  return new Decimal(value);
}

/** Decimal difference after - before as a plain string. */
export function delta(before: string, after: string): string {
  return dec(after).minus(dec(before)).toFixed(2);
}

/** Ids of all transactions touching an account, in the order the API lists them. */
export async function transactionIds(owner: {
  userName: string;
  accountId: number;
}): Promise<number[]> {
  const result = await gql<{
    user: { accounts: { id: number; transactions: { id: number }[] }[] } | null;
  }>(
    `query($name: String!) { user(name: $name) { accounts { id transactions { id } } } }`,
    { name: owner.userName },
  );
  const account = result.data?.user?.accounts.find(
    (candidate) => candidate.id === owner.accountId,
  );
  if (!account) {
    throw new Error(`Account ${owner.accountId} not found`);
  }
  return account.transactions.map((transaction) => transaction.id);
}

/** Deposits just enough to make `available` of the account at least `minimum`. */
export async function ensureAvailable(
  owner: { userName: string; accountId: number },
  minimum: string,
): Promise<void> {
  const state = await readAccount(owner);
  const missing = dec(minimum).minus(dec(state.available));
  if (missing.greaterThan(0)) {
    const result = await deposit(owner.accountId, missing.toFixed(2));
    if (result.errors) {
      throw new Error('Top-up deposit failed');
    }
  }
}

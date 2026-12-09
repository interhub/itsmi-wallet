import DataLoader from 'dataloader';
import { PrismaService } from '../prisma/prisma.service.js';
import { Account } from './models/account.model.js';
import { MonthlyStat } from './models/monthly-stat.model.js';
import { Transaction } from './models/transaction.model.js';
import {
  findAccountsByUserIds,
  findBalances,
  findMonthlyStatsByAccountIds,
  findMonthlyStatsByUserIds,
  findTransactionsByAccountIds,
  type AccountBalance,
} from './wallet.queries.js';

export interface Loaders {
  accountsByUserId: DataLoader<number, Account[]>;
  balanceByAccountId: DataLoader<number, AccountBalance>;
  transactionsByAccountId: DataLoader<number, Transaction[]>;
  monthlyStatsByUserId: DataLoader<number, MonthlyStat[]>;
  monthlyStatsByAccountId: DataLoader<number, MonthlyStat[]>;
}

export interface GraphQLContext {
  loaders: Loaders;
}

function groupLoader<V>(
  load: (keys: readonly number[]) => Promise<Map<number, V[]>>,
): DataLoader<number, V[]> {
  return new DataLoader<number, V[]>(async (keys) => {
    const grouped = await load(keys);
    return keys.map((key) => grouped.get(key) ?? []);
  });
}

/** A fresh set of loaders: create one per GraphQL request. */
export function createLoaders(prisma: PrismaService): Loaders {
  return {
    accountsByUserId: groupLoader((ids) => findAccountsByUserIds(prisma, ids)),
    balanceByAccountId: new DataLoader<number, AccountBalance>(async (keys) => {
      const balances = await findBalances(prisma, keys);
      return keys.map(
        (key) => balances.get(key) ?? new Error(`Account ${key} was not found`),
      );
    }),
    transactionsByAccountId: groupLoader((ids) =>
      findTransactionsByAccountIds(prisma, ids),
    ),
    monthlyStatsByUserId: groupLoader((ids) =>
      findMonthlyStatsByUserIds(prisma, ids),
    ),
    monthlyStatsByAccountId: groupLoader((ids) =>
      findMonthlyStatsByAccountIds(prisma, ids),
    ),
  };
}

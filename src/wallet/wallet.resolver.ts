import {
  Args,
  Context,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { PrismaService } from '../prisma/prisma.service.js';
import type { GraphQLContext } from './loaders.js';
import { formatMoney } from './money.js';
import { Account } from './models/account.model.js';
import { MonthlyStat } from './models/monthly-stat.model.js';
import { Transaction } from './models/transaction.model.js';
import { User } from './models/user.model.js';
import { findUserByName } from './wallet.queries.js';
import { WalletService } from './wallet.service.js';

@Resolver()
export class WalletResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
  ) {}

  @Query(() => User, { nullable: true })
  user(@Args('name') name: string): Promise<User | null> {
    return findUserByName(this.prisma, name);
  }

  @Mutation(() => Transaction)
  deposit(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount') amount: string,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<Transaction> {
    return this.wallet.deposit(accountId, amount, idempotencyKey);
  }

  @Mutation(() => Transaction)
  withdraw(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount') amount: string,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<Transaction> {
    return this.wallet.withdraw(accountId, amount, idempotencyKey);
  }

  @Mutation(() => Transaction)
  transfer(
    @Args('fromAccountId', { type: () => Int }) fromAccountId: number,
    @Args('toAccountId', { type: () => Int }) toAccountId: number,
    @Args('amount') amount: string,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<Transaction> {
    return this.wallet.transfer(
      fromAccountId,
      toAccountId,
      amount,
      idempotencyKey,
    );
  }
}

@Resolver(() => User)
export class UserResolver {
  @ResolveField(() => [Account])
  accounts(
    @Parent() user: User,
    @Context() ctx: GraphQLContext,
  ): Promise<Account[]> {
    return ctx.loaders.accountsByUserId.load(user.id);
  }

  @ResolveField(() => [MonthlyStat])
  monthlyStats(
    @Parent() user: User,
    @Context() ctx: GraphQLContext,
  ): Promise<MonthlyStat[]> {
    return ctx.loaders.monthlyStatsByUserId.load(user.id);
  }
}

@Resolver(() => Account)
export class AccountResolver {
  @ResolveField(() => String)
  async balance(
    @Parent() account: Account,
    @Context() ctx: GraphQLContext,
  ): Promise<string> {
    const balances = await ctx.loaders.balanceByAccountId.load(account.id);
    return formatMoney(balances.balance);
  }

  @ResolveField(() => String)
  async available(
    @Parent() account: Account,
    @Context() ctx: GraphQLContext,
  ): Promise<string> {
    const balances = await ctx.loaders.balanceByAccountId.load(account.id);
    return formatMoney(balances.available);
  }

  @ResolveField(() => [Transaction])
  transactions(
    @Parent() account: Account,
    @Context() ctx: GraphQLContext,
  ): Promise<Transaction[]> {
    return ctx.loaders.transactionsByAccountId.load(account.id);
  }

  @ResolveField(() => [MonthlyStat])
  monthlyStats(
    @Parent() account: Account,
    @Context() ctx: GraphQLContext,
  ): Promise<MonthlyStat[]> {
    return ctx.loaders.monthlyStatsByAccountId.load(account.id);
  }
}

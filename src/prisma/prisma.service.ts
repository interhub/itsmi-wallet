import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const SQL_LOG_PREVIEW_LENGTH = 80;

@Injectable()
export class PrismaService
  extends PrismaClient<{
    adapter: PrismaPg;
    log: [{ emit: 'event'; level: 'query' }];
  }>
  implements OnModuleDestroy
{
  constructor() {
    super({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
      log: [{ emit: 'event', level: 'query' }],
    });
    if (process.env.PRISMA_QUERY_LOG === '1') {
      this.$on('query', (event) => {
        console.log('[sql]', event.query.slice(0, SQL_LOG_PREVIEW_LENGTH));
      });
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

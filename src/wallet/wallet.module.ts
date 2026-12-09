import { Module } from '@nestjs/common';
import {
  AccountResolver,
  UserResolver,
  WalletResolver,
} from './wallet.resolver.js';
import { WalletService } from './wallet.service.js';

@Module({
  providers: [WalletService, WalletResolver, UserResolver, AccountResolver],
  exports: [WalletService],
})
export class WalletModule {}

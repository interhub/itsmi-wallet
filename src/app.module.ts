import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { HealthController } from './health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrismaService } from './prisma/prisma.service.js';
import { createLoaders, type GraphQLContext } from './wallet/loaders.js';
import { WalletModule } from './wallet/wallet.module.js';

@Module({
  imports: [
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [PrismaModule],
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): ApolloDriverConfig => ({
        autoSchemaFile: true,
        playground: false,
        includeStacktraceInErrorResponses: false,
        plugins: [ApolloServerPluginLandingPageLocalDefault()],
        context: (): GraphQLContext => ({ loaders: createLoaders(prisma) }),
      }),
    }),
    PrismaModule,
    WalletModule,
  ],
  controllers: [HealthController],
  providers: [AppResolver],
})
export class AppModule {}

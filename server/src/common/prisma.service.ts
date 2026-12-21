import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ensureDbConstraints } from './db-constraints';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Mặc định của Prisma là 2s/5s: quá ngắn khi nhiều thao tác xếp hàng chờ khóa dòng trên SQL Express.
    super({ transactionOptions: { maxWait: 5_000, timeout: 15_000 } });
  }
  async onModuleInit() {
    await this.$connect();
    await ensureDbConstraints(this);
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

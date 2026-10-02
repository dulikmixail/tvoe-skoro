import { Module } from '@nestjs/common';
import { Database } from './database';
import { CleanupService } from './cleanup.service';

@Module({
  providers: [Database, CleanupService],
  exports: [Database, CleanupService],
})
export class DatabaseModule {}

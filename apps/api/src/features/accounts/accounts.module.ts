import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { AuthModule } from '../auth/auth.module';
import { GuestModule } from '../guest/guest.module';
import { HttpModule } from '../../common/http/http.module';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { ArchiveReadService } from './archive-read.service';

@Module({
  imports: [DatabaseModule, AuthModule, GuestModule, HttpModule],
  controllers: [AccountsController],
  providers: [AccountsService, ArchiveReadService],
})
export class AccountsModule {}

import { Module } from '@nestjs/common';
import { HttpModule } from '../../common/http/http.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { GuestController } from './guest.controller';
import { GuestService } from './guest.service';

@Module({
  imports: [DatabaseModule, HttpModule],
  controllers: [GuestController],
  providers: [GuestService],
  exports: [GuestService],
})
export class GuestModule {}

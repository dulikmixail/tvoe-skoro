import { Module } from '@nestjs/common';
import { HttpModule } from '../../common/http/http.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { AuthModule } from '../auth/auth.module';
import { GuestModule } from '../guest/guest.module';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';

@Module({
  imports: [DatabaseModule, GuestModule, AuthModule, HttpModule],
  controllers: [RoomsController],
  providers: [RoomsService],
})
export class RoomsModule {}

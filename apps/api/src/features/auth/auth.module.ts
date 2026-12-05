import { Module } from '@nestjs/common';
import { HttpModule } from '../../common/http/http.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { EmailModule } from '../../infrastructure/email/email.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TelegramAuthController } from './telegram-auth.controller';

@Module({
  imports: [DatabaseModule, EmailModule, HttpModule],
  controllers: [AuthController, TelegramAuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}

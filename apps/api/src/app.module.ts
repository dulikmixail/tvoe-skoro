import { DynamicModule, Module } from '@nestjs/common';
import { HttpModule } from './common/http/http.module';
import { AccountsModule } from './features/accounts/accounts.module';
import { AuthModule } from './features/auth/auth.module';
import { GuestModule } from './features/guest/guest.module';
import { HealthModule } from './features/health/health.module';
import { RoomsModule } from './features/rooms/rooms.module';
import type { Config } from './infrastructure/config/config';
import { ConfigModule } from './infrastructure/config/config.module';

@Module({
  imports: [HttpModule, GuestModule, AuthModule, RoomsModule, AccountsModule, HealthModule],
})
export class AppModule {
  static register(config: Config): DynamicModule {
    return { module: AppModule, imports: [ConfigModule.register(config)] };
  }
}

import { Controller, Get, Inject } from '@nestjs/common';
import { ApiError } from '../../common/http/errors';
import { Database } from '../../infrastructure/database/database';

@Controller('api')
export class HealthController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('health')
  async health(): Promise<{ status: 'ok' }> {
    return this.ready();
  }

  @Get('ready')
  async ready(): Promise<{ status: 'ok' }> {
    try {
      await this.database.checkReadiness();
      return { status: 'ok' };
    } catch {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Сервис временно недоступен.');
    }
  }
}

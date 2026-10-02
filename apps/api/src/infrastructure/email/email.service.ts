import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { Config } from '../config/config';
import { APP_CONFIG } from '../config/config.module';
import { ApiError } from '../../common/http/errors';

@Injectable()
export class EmailService implements OnModuleDestroy {
  private readonly transport: Transporter | null;
  constructor(@Inject(APP_CONFIG) private readonly config: Config) {
    this.transport = config.smtp.host
      ? nodemailer.createTransport({
          host: config.smtp.host,
          port: config.smtp.port,
          secure: config.smtp.secure,
          requireTLS: config.smtp.requireTLS,
          ...(config.smtp.user ? { auth: { user: config.smtp.user, pass: config.smtp.pass } } : {}),
          connectionTimeout: 5_000,
          greetingTimeout: 5_000,
          socketTimeout: 8_000,
          logger: false,
          debug: false,
          disableFileAccess: true,
          disableUrlAccess: true,
        })
      : null;
  }
  available(): boolean {
    return this.transport !== null;
  }
  async sendCode(email: string, code: string): Promise<void> {
    if (!this.transport) this.unavailable();
    try {
      const result = await this.transport!.sendMail({
        from: this.config.smtp.from,
        to: { name: '', address: email },
        subject: 'Твой код для «Клуба скоро»',
        text: `Код для входа в «Клуб скоро»: ${code}\n\nОн действует 10 минут. Используй последнее письмо.\nЕсли ты не запрашивал код, просто не используй его.`,
      });
      if (!result.accepted?.length) this.unavailable();
    } catch {
      this.unavailable();
    }
  }
  private unavailable(): never {
    throw new ApiError(503, 'EMAIL_UNAVAILABLE', 'Не удалось отправить письмо. Попробуй позже.');
  }
  onModuleDestroy(): void {
    this.transport?.close();
  }
}

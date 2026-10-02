import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { ValidationError } from '../../../../../packages/shared/src/index';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof ValidationError) {
      response.status(400).json({
        code: exception.code,
        message: exception.message,
        fieldErrors: exception.fieldErrors,
      });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'object' && body && 'code' in body) {
        response.status(exception.getStatus()).json(body);
        return;
      }
      const status = exception.getStatus();
      response.status(status).json({
        code: status === 404 ? 'NOT_FOUND' : 'REQUEST_ERROR',
        message: status === 404 ? 'Страница не найдена.' : 'Не удалось обработать запрос.',
      });
      return;
    }
    // Never expose database messages, request URLs, cookies or submitted answers.
    response.status(500).json({
      code: 'INTERNAL_ERROR',
      message: 'Не удалось выполнить запрос. Попробуйте ещё раз.',
    });
  }
}

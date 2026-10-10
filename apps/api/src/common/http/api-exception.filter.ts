import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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
    // Only generated IDs and fixed categories are logged: exception messages,
    // SQL, request URLs, cookies and submitted answers can contain private data.
    const requestId = randomUUID();
    const databaseCode =
      exception instanceof Error && 'code' in exception ? exception.code : undefined;
    const category =
      typeof databaseCode === 'string' && ['57014', '55P03', '25P03'].includes(databaseCode)
        ? 'database_timeout'
        : typeof databaseCode === 'string' && ['23503', '23505', '23514'].includes(databaseCode)
          ? 'database_constraint'
          : exception instanceof TypeError
            ? 'type_error'
            : exception instanceof RangeError
              ? 'range_error'
              : exception instanceof SyntaxError
                ? 'syntax_error'
                : 'unexpected_error';
    process.stderr.write(
      JSON.stringify({ event: 'api_unexpected_error', requestId, category }) + '\n',
    );
    response.setHeader('X-Request-ID', requestId);
    response.status(500).json({
      code: 'INTERNAL_ERROR',
      message: 'Не удалось выполнить запрос. Попробуйте ещё раз.',
      requestId,
    });
  }
}

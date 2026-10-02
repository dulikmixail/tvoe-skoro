import { HttpException } from '@nestjs/common';

export class ApiError extends HttpException {
  constructor(status: number, code: string, message: string, fieldErrors?: Record<string, string>) {
    super({ code, message, ...(fieldErrors ? { fieldErrors } : {}) }, status);
  }
}
export function validationError(fieldErrors: Record<string, string>): never {
  throw new ApiError(400, 'VALIDATION_ERROR', 'Проверьте ответы и попробуйте снова.', fieldErrors);
}
export function unavailable(): never {
  throw new ApiError(404, 'SESSION_NOT_FOUND', 'Комната недоступна или срок ссылки истёк.');
}
export function expired(): never {
  throw new ApiError(410, 'SESSION_EXPIRED', 'Срок комнаты истёк.');
}

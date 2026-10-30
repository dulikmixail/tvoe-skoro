import { HttpErrorResponse } from '@angular/common/http';
import { errorCode } from '../http/request-errors';

export function accountError(
  error: unknown,
  fallback = 'Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.',
): string {
  const code = errorCode(error);
  if (code === 'EMAIL_UNAVAILABLE') return 'Не удалось отправить письмо. Попробуй позже.';
  if (
    code === 'CODE_INVALID' ||
    code === 'INVALID_CODE' ||
    code === 'CHALLENGE_INVALID' ||
    code === 'CODE_EXPIRED'
  )
    return 'Код не подошёл или истёк. Проверь его или запроси новый.';
  if (code === 'GUEST_PROOF_REQUIRED')
    return 'Для сохранения открой этот раунд в браузере, где отвечал.';
  if (code === 'PARTICIPATION_CLAIMED')
    return 'Эти ответы уже сохранены в другом аккаунте. Мы не стали менять привязку.';
  if (code === 'ACCOUNT_ALREADY_IN_ROOM')
    return 'Этот аккаунт уже связан с другим участием в этом раунде. Сохранить оба участия в один аккаунт нельзя.';
  if (code === 'ARCHIVE_DELETED')
    return 'Эта личная запись была удалена. Её нельзя сохранить заново из этой комнаты.';
  if (code === 'SESSION_EXPIRED')
    return 'Срок этого раунда закончился. Его уже нельзя сохранить. Можно начать новый.';
  if (code === 'RESULTS_NOT_READY')
    return 'Сохранить свои ответы можно после завершения раунда обоими участниками.';
  if (error instanceof HttpErrorResponse && error.status === 401)
    return 'Сеанс входа закончился. Войди снова по email.';
  if (error instanceof HttpErrorResponse && error.status === 429)
    return 'Слишком много запросов. Подожди немного перед повторной попыткой.';
  if (error instanceof HttpErrorResponse && error.status === 404)
    return 'Эта запись или комната недоступна.';
  if (
    code === 'VALIDATION_ERROR' &&
    error instanceof HttpErrorResponse &&
    typeof error.error?.message === 'string'
  )
    return error.error.message;
  return fallback;
}

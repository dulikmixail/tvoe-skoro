# Реализация аккаунтов: контракт

Работа начата 2 октября 2026 по прямому запросу пользователя. Angular + Nest + PostgreSQL; никаких кодов/успехов из макета. Общие типы и валидация в packages/shared.

## API

- GET /api/account → AccountState {account: {id,email} | null}.
- POST /api/auth/request-code {email} → EmailChallenge {challengeId,expiresAt,resendAt}; одинаково для нового/существующего адреса. SMTP реально принял письмо либо 503 EMAIL_UNAVAILABLE. Шесть цифр,10мин,5попыток,60с между письмами,5писем/час на адрес; IP ограничен отдельно. Новый запрос отзывает старый код только того же браузера; запрос из другого браузера не лишает владельца уже полученного кода. Общая email-квота остаётся защитой от спама и может расходоваться посторонними запросами. Retry-After при429.
- POST /api/auth/verify-code {challengeId,code} → AccountState с account; создаёт аккаунт или входит. Challenge привязан к отдельной случайной HttpOnly cookie браузера; секреты хранятся хешами/HMAC. Повтор того же успешного подтверждения из того же браузера допускается кратко для восстановления потерянного ответа; повтор не выпускает новые независимые сеансы и не обходит выход. Код/токены не возвращаются в JSON и не логируются.
- POST /api/auth/logout →204, отзывает текущий серверный сеанс, очищает только account/challenge cookies.
- DELETE /api/account {confirmation:"delete-account"} →204, удаляет аккаунт, все его сеансы и архив. Гостевые ответы и72ч общей комнаты сохраняются; существующая гостевая cookie продолжает работать.
- GET /api/account/answers?before=UUID → PersonalAnswersList {entries:PersonalAnswersSummary[],nextCursor:string|null}. Не более10 записей по savedAt DESC/id ASC; курсор только собственный, включая сохранённую отметку удаления. Неверный query400, чужой/неизвестный курсор404. JSON снимков не читается при запросе списка.
- GET /api/account/answers/:id → PersonalAnswers (summary + questions[] + answers[]).
- DELETE /api/account/answers/:id →204, повтор идемпотентен, не удаляет гостевую комнату. До истечения этой комнаты удалённую запись не создавать заново автоматически.
- GET /api/sessions/:id/personal-answers → PersonalAnswersState {status:available|saved|deleted|unavailable,entryId?}; нужен account и собственная guest cookie либо уже привязанное участие.
- POST /api/sessions/:id/personal-answers {consent:true} → PersonalAnswersState saved +entryId. Нужны аккаунт, исходная guest cookie, оба финальных submit и активная комната. Только пять собственных ответов и снимок вопросов; не сравнения/чужие ответы. Повтор →тот же id. После удаления записи409 ARCHIVE_DELETED. Истечение410 SESSION_EXPIRED, недоступный владелец403 GUEST_PROOF_REQUIRED, конфликт409 PARTICIPATION_CLAIMED или ACCOUNT_ALREADY_IN_ROOM. Не раскрывать другой email.

Summary: id,questionSetVersion,savedAt,completedAt,sourceSessionId,roomExpiresAt (ISO даты). Архив хранится до удаления владельцем независимо от очистки гостевой комнаты. Снимок вопросов сохраняет версию/тексты. GET room/results также допускают доступ через account к уже явно привязанному участию с другого устройства. Cookie аккаунта не даёт доступа к остальным гостевым комнатам и не связывает новые автоматически.

## Сеансы и доставка

Account cookie: HttpOnly,SameSite=Lax,Path=/,Secure и __Host-soon_account в production; soon_account_dev только development. Случайные32байта,SHA-256 в БД, срок30дней без бессрочного продления. На входе ротация; при выходе сеанс и возможность повтора подтверждения отозваны. Удаление аккаунта отзывает все устройства. Origin проверяется для всех изменений.

SMTP через Nodemailer, переменные SMTP_HOST,SMTP_PORT,SMTP_SECURE,SMTP_USER,SMTP_PASS,SMTP_FROM,AUTH_CODE_SECRET. Production требует постоянный секрет не короче32символов независимо от наличия SMTP; настроенная production-доставка требует TLS, без вывода кодов. Без настройки доставки гостевой MVP работает, запрос кода отвечает503. Локально Mailpit на127.0.0.1:11025, ящик на127.0.0.1:18025. Реальную внешнюю доставку подключим после выбора сервиса пользователем.

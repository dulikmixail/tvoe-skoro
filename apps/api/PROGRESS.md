# Backend: точка продолжения

Обновлено 2 октября 2026. Не начинать реализацию заново; требования и общая точка — `REQUIREMENTS.md`, `PROGRESS.md`.

## Готово
- NestJS по функциям: `features/guest`, `auth`, `rooms`, `accounts`, `health`; собственные контроллеры/сервисы/модули и типы. Корневой `AppModule` собирает модули. `app.ts` сохраняет `createApp({config?:Partial<Config>})` для тестов и только настраивает/инициализирует приложение.
- `infrastructure/config` — проверенный конфиг и единый DI token `APP_CONFIG`; `database` — pool/транзакции/очистка; `email` — SMTP. Сервисы создаёт Nest, ручные фабрики удалены; явные `@Inject` работают и в compiled Node, и под tsx без decorator metadata.
- `common/http` — единый exception filter через `APP_FILTER`, лимиты, middleware Origin/security, JSON16КБ, статика, чтение непротиворечивой cookie и IP с явно доверенным proxy. Все API пути, статусы/ошибки/русские тексты сохранены.
- `/api/health` сохраняет проверку БД и `{status:'ok'}`; новый `/api/ready` проверяет тот же безопасный probe. Получение соединения ограничено5с, запрос2с; при ошибке503 `SERVICE_UNAVAILABLE`, без секретов/текста pg.
- Shutdown отменяет таймер очистки, ждёт уже начатую очистку и прекращает новые запуски; pool закрывается в `onApplicationShutdown` после модульных hooks и HTTP. Ошибка init/listen также закрывает приложение. `main.ts` включает shutdown hooks и берёт port из проверенного конфигурационного DI.
- Не менялись миграции001/002, схема, вопросник и бизнес-правила: SHA256 гостевые/аккаунтные токены, proof HMAC/receipt, SMTP TLS/таймауты, код6цифр/10мин/5попыток,60с/5писем на email в БД, аккаунт30дней; browser→email advisory locks; account→room locks при согласии/сохранении; исходная guest proof, только собственные5, другой аккаунт не импортирует комнату; tombstone до expiry, удаление аккаунта отзывает сеансы. Гостевые72ч, immutable submit и защита чужих ответов сохранены.
- Новый `tests/unit/api-lifecycle.test.ts`: реальный Nest DI под tsx и независимые конфиги/pools; readiness и безопасная503; ожидание очистки при shutdown. Эти проверки не подключаются к БД, не слушают порт и не отправляют письма. Пути импортов старых backend tests обновлены.

## Фактически проверено после рефакторинга
- `npm run build:api` прошёл; unit49/49 (прежние46 +3 lifecycle) прошли; `git diff --check` прошёл.
- Root после объединения: ESLint/Prettier/строгий TS тестов, полный API+web build, unit54/54, integration32/32(14,1с), E2E6/6(1,3мин) с Mailpit прошли. Проверки последовательно и исключительно в `soon_test`; QA3001/3002 после завершения свободны.
- Angular22.2.1/npmci/audit0; CI подготовлен. Backup/restore и proxy-логи проверены локально. Production Docker buildlinux/amd64/runtime smoke прошли: миграции/готовность/nonroot/read_only/static/Origin/hostcookie и503 при недоступности собственнойisolatedsoon_test; fixturesудалены. Итог в root PROGRESS.md.

## Ограничения и продолжение
- Основная БД `soon` на55432/контейнер`tvoe-skoro-db-1` не менялась;5432 чужой. Никаких внешних писем. Mailpit локально SMTP11025/UI18025; `.env`/секреты не читать в журнал.
- In-memory IP/guest лимиты рассчитаны на один backend, сбрасываются при рестарте; SMTP email limits долговечны в PostgreSQL. DB max10; без ORM/лишнего repository слоя.
- Публичный HTTPS, внешний SMTP, реальные Android/Samsung Internet/iOS и пилот ещё не проверены. Локальные backup/restore и deployment-инструкция готовы; scheduler/внешнее шифрованное хранилище не подключены.
- Архитектурные источники: [Nest modules](https://docs.nestjs.com/modules), [providers/explicit tokens](https://docs.nestjs.com/providers), [APP_FILTER](https://docs.nestjs.com/exception-filters), [lifecycle](https://docs.nestjs.com/fundamentals/lifecycle-events).

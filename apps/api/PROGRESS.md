# Backend: точка продолжения

## Telegram — 5 декабря

- Mini App проверяет HMAC, время запуска и одноразовость данных. Веб-вход проверяет состояние браузера, использует PKCE и проверяет подписанный ID-токен Telegram. Миграция 004 добавляет уникальный Telegram ID и допускает аккаунты без email. Оба способа входа выдают стандартную аккаунтную cookie. Интеграции 45/45 PASS в отдельной `soon_test`; обмен с настоящим Telegram ждёт настройки бота.

## Импорты без /index — завершено 4 ноября

- Все 12 shared module specifiers в семи API-файлах используют packages/shared/src без /index, включая ArchiveReadService. TypeScript разрешает их в тот же index.ts; тела реализаций сохранены. Новых зависимостей, SQL/DTO/миграций и изменений DI нет.
- Node 24.22.2: полный `npm run check` PASS, unit **324/324**; integration **44/44 PASS** в soon_test подтверждает и запуск собранного API с directory imports. Затем полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test; Mailpit локальный без relay, снимки/traces/video отключены. Временные API остановлены runners, порты 3001/3002 свободны. Регламент и журналы обновлены; этап завершён. Оба этапа включены по просьбе пользователя в коммит `Extract archive reads and simplify shared imports` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Ops/реальные устройства/HTTPS не повторялись.

## ArchiveReadService — завершён 4 ноября

- Чтение списка архива, словарика, личной записи и истории перенесено из AccountsService вместе с SQL, курсорами и маппингом в ArchiveReadService. Provider зарегистрирован в AccountsModule; четыре GET используют его напрямую после прежнего access()/лимита. AccountsService сохраняет state/save/deleteEntry/deleteAccount, account→room locks и savedState; сервисы не зависят друг от друга.
- На Node 24.22.2 baseline integration **44/44 PASS** в soon_test; AST-сверка с `b22550d` подтвердила идентичность всех 12 методов и типов/констант/маппинга, history по-прежнему один SQL statement. AccountsService 463→221 строк; ArchiveReadService — 255 строк.
- Финальный `npm run check` PASS, unit **324/324**; затем integration **44/44** и полный isolated E2E **39/39 PASS** (1,8 мин), последовательно только в soon_test. Mailpit локальный без relay, снимки/traces/video отключены; существующие db/mail не перезапускались/пересоздавались. Временные API остановлены runners, порты 3001/3002 свободны. Архитектура/аудит/README/журналы обновлены; этап завершён. Оба этапа включены по просьбе пользователя в коммит `Extract archive reads and simplify shared imports` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. SQL/DTO/миграции/зависимости/Angular и тестовые сценарии не менялись; ops/реальные устройства/HTTPS не повторялись.

## Завершающий проход, пункт 1 — 1 ноября

- RoomIdentity стал единым аргументом status/submit/results и внутреннего room в RoomsService. Убраны две проверки старой формы GuestRow; все три controller-вызова уже использовали новый контекст. Поиск участия остаётся guest-first/account-second; create/join продолжают принимать GuestRow.
- TestApiProcess отменяет проигравший timeout после Promise.race, сохраняя 5-секундный deadline до SIGKILL. Две subprocess unit проверяют естественный выход Node и force-kill через управляемые часы. На проектном Node **24.22.2** финальный `npm run check` PASS, unit **324/324**; затем integration **44/44** и полный isolated E2E **39/39 PASS** в soon_test. API остановлены runners. Пункт 1 завершён. По просьбе пользователя этап включён в коммит `Simplify room identity and cancel API shutdown timers` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Helpers/ArchiveReadService отдельно.

## F05: микросекунды completedAt — 1 ноября

- AccountsService.save вычисляет max(submitted_at) средствами PostgreSQL прямо в INSERT снимка; вычисление через Date и лишний параметр удалены. Дополнительного запроса/миграции нет; прежние account/room locks, consent, ownership, idempotency/tombstone guards и публичный формат дат сохранены.
- Новая HTTP save-регрессия на старом коде дала **43 PASS/1 FAIL** (сохранено .036000 вместо .036937). После исправления полный `npm run check` PASS, unit **322/322**; затем integration **44/44** и полный isolated E2E **39/39 PASS** в soon_test: позднее партнёр/владелец/равные timestamps и история трёх реальных снимков одной ms. Временные API остановлены runners. F05 завершён, основные пункты аудита закрыты. По просьбе пользователя этап включён в коммит `Preserve microseconds in saved round completion times` 1 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Необязательная чистка отдельно.

## F12: Promise lint и shared-валидация — 31 октября

- Для API включены type-aware no-floating-promises/no-misused-promises и запрет статических импортов web; текущий backend прошёл правила без правок. validateSubmission в shared сужает unknown чистым range-предикатом, отдельно учитывает seen IDs и хранит только проверенные Answer; as number удалены, точные поля/сообщения/порядок ошибок сохранены.
- Финальный `npm run check` PASS, unit **322/322**; сравнение старой и новой валидации на **19 330** входах — без отличий. Последовательно integration **43/43** и полный isolated E2E **39/39 PASS** только в `soon_test`. API остановлены runners; backend-исходники/SQL/сохранение completedAt не менялись. F12 завершён; по просьбе пользователя этап включён в коммит `Strengthen lint policies and simplify submission validation` 1 ноября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. F05 остаётся отдельным этапом.

## F11: защита интеграционных entry points — 31 октября

- Тестовые Pool и managed API используют единый строгий валидатор локального soon_test до I/O; TEST_DATABASE_URL/DATABASE_URL обязательны и совпадают после нормализации. Дочерний API получает нормализованный URL и отключённые dotenv override. Рабочие backend-код/SQL/миграции не менялись; save-path F05 остаётся отдельным этапом.
- Финальный `npm run check` PASS, unit **296/296**; после последней правки запускателя повторный integration **43/43 PASS**. Целевой account E2E **1/1 PASS**. Реальные DB-прогоны только в `soon_test`; отрицательные URL проверялись с подменённым I/O, без подключения к основной БД/чужому 5432. Временные API остановлены runners. По просьбе пользователя этап включён в коммит `Enforce database isolation at test entry points` 31 октября; при фиксации проверены состав изменений и diff, тесты повторно не запускались.

## DTO, SQL-проекции и общая валидация — 30 октября

- F09: ответы `invitation`/`status`/`submit`/`results` и внутреннего `state` в RoomsService явно связаны с shared DTO; у `join` указан внутренний тип результата. Для mutable DTO копируется массив readonly-реестра вопросов; JSON и опубликованные наборы сохранены.
- AccountsService выбирает точные поля состояния сохранения и предыдущей записи без JSON-массивов. Живые snapshots отделены от состояния/признака удаления; явные проекции dictionary/detail и вариант отсутствующей LEFT JOIN строки истории позволили убрать прежние `!`. SQL истории, фильтры, блокировки и транзакции сохранены. F05 с точностью completedAt не входит в этап.
- Вместо локальных regex используется общий `isUuid`; после повторной проверки потребителей удалены `validationError`, `CURRENT_QUESTION_SET` и файл-обёртка `TIME_RU_V1`. Разделение ArchiveReadService и runtime aliases не выполнялись.
- Полный `npm run check` PASS, unit **203/203**, затем integration **43/43** и full isolated E2E **23/23** PASS только в `soon_test`. Compiler API-пробы неверных status/action: исходный inferred-код компилируется, явные DTO дают TS2322. Включено в коммит `Refine error handling, UUID validation and API contracts` 30 октября; препятствий нет.

## F04: обработка отказов мигратора — 29 октября

- `migrate()` гарантирует завершение Pool при ошибке connect; ошибки rollback/unlock/release/end не маскируют первичную причину. Неисправный клиент и соединение с неподтверждённым advisory lock уничтожаются. Сигнатура и SQL-миграции сохранены.
- Новый `tests/unit/migrate.test.ts` проверяет публичную функцию через mock публичных методов Pool и временные SQL-fixtures: исходный код 4 PASS/6 FAIL, исправленный 10/10 PASS. Полный check unit **196/196**, integration **43/43** и full isolated E2E **23/23** PASS только в `soon_test`. Независимое ревью без блокеров. F05 и DTO/SQL-улучшения остаются отдельными этапами. Включено в коммит `Fix async account races and migration cleanup` 30 октября.

## Разделение shared (пункт 4) — 28 октября 2026

- Общие контракты и доменная валидация перенесены из `packages/shared/src/index.ts` в предметные файлы; прежние 50 публичных экспортов сохранены. API продолжает импортировать публичный index, правила и сообщения ошибок не менялись. Структура описана в `docs/ARCHITECTURE.md`.
- Полный `npm run check` PASS (unit 172/172, сборки API/web), integration **43/43**, полный isolated E2E **19/19**. DB-проверки последовательные, только `soon_test`; временные API остановлены runners. Этап включён в коммит `Split shared contracts and validation by domain` 29 октября; препятствий нет.

## Исправления аудитов — 10 октября 2026

- Запрос кода из другого браузера сохраняет ранее доставленный код владельца; общая email-квота остаётся. Production-секрет обязателен независимо от SMTP. SQL: statement10с, lock3с, idle transaction15с; ошибка rollback уничтожает соединение, исходная ошибка сохраняется.
- Общий лимит API300/IP/мин до БД и бюджет дорогих операций60/identity/мин. Неожиданная500 содержит requestId, журнал — только ID и фиксированную категорию. Архив читает краткие поля страницами по10, проверяет владельца курсора и сохраняет микросекунды/отметки удаления. Миграция003 добавляет индексы saved/completed; старые SQL не менялись. Партнёр выбирается по ID участия.
- Финальный `npm run check`:166/166 unit, сборки и проверки стиля/типов PASS. Integration43/43 толькоsoon_test. Ops/runtime/restore PASS: ограниченная роль без superuser/CREATE/доступа к миграциям, обычная комната, повтор миграций и безопасный отказ БД. Главная локальная soon не менялась; production роль применяется новым migration wrapper.
- Посторонние могут расходовать общий email-бюджет, но уже доставленный владельцу код остаётся рабочим. Несколько backend требуют общей архитектуры лимитов. Внешний SMTP/HTTPS/устройства отдельно.


## История ситуации, часть 2: готова 5 октября

Перед этапом создан `ac144e2`. Protected history GET по own anchor/saved question, exact signature доLIMIT11, весь own undeleted архив;10/page, completedAtDESC/IDASC иSQLmicros, минимальный selectedrange/null DTO. Unknown savedversion/UnicodeID безregistryallowlist. Deleted historycursor404; tombstone очищает вопросы, consent/schema/72ч прежние. APIbuild/lint/format/strictTS и root integration39/39 (14,94с) passed; realaccount/history E2E passed. DB толькоsoon_test, serialmanagedprocessesостановлены. Часть 2 включена в коммит `Connect saved answer history and preserve navigation`. По просьбе пользователя — логическая пауза; часть 3 и новые проверки только по следующей команде. Препятствий нет.

Обновлено 5 октября 2026. Не начинать реализацию заново; требования и общая точка — `REQUIREMENTS.md`, `PROGRESS.md`.

## История ситуации: правила части 1 готовы, 5 октября

`docs/dictionary/HISTORY.md`: весь own consented undeleted архив, exact version + saved id/context/text/min/max/step; выбранная запись включена, старые формулировки не заменяются текущим registry. completedAt означает завершение общего раунда (max двух submitted_at), не собственную отправку; DESC + ID ASC, missing≠0, общий масштаб/точки, без средних/оценок. Будущий сервер определит ситуацию через own исходную запись/question ID и проверку владельца; конкретный контракт пока не задан. Consent/delete/72 часа прежние.

Самостоятельный макет на вымышленных ответах готов; standalone file:// Chromium QA5/5 и форматирование/синтаксис прошли. API/routes/shared/SQL/schema/БД этой частью не менялись; integration/SMTP/build не повторялись. Старые search diffs сохранены. API+Angular — следующая отдельная часть; новые изменения без коммита, препятствий нет.

## Поиск и фильтры: завершены 5 октября

Основа `1b94cc5`. GET `/api/account/dictionary` принимает строгие одиночные `q` (до 80 символов), `themeId` из реестра и прежний UUID `before`. Shared задаёт нормализацию/извлечение сохранённой фразы. SQL применяет поиск и тему ко всей собственной коллекции до LIMIT 11, параметризован и ищет буквальную подстроку; регистр/е-ё/кавычки/JS whitespace совпадают с UI. Возвращаются полные snapshots, до 10 подходящих раундов и nextCursor; owner/tombstone/микросекунды сохранены. Схема, миграции, согласие, удаление и 72 часа не менялись.

API build, lint/format/строгий TS, unit **127/127**, integration **37/37** (14,7 с) прошли. Проверены сочетания поиска/темы/курсора, совпадения за исходной первой десяткой, literal %/_/апостроф, historical fallback, foreign/deleted и точная пагинация. Настоящий account E2E подтвердил поиск с темой и полный DTO; все 9 браузерных сценариев проверены как 8 остальных + отдельный dictionary 1/1 после правки тестовых часов, продукт не менялся. DB runners только `soon_test`, последовательно; локальная почта без relay, свои QA-серверы остановлены. Новые изменения без коммита, препятствий нет.

## Словарик: часть 1 завершена 5 октября

Защищённый GET `/api/account/dictionary`: до10 own undeleted snapshots с nextCursor. Query/UUID validation, owner-scoped cursor, keyset с точностью PostgreSQL/id tie-break, retained tombstone cursor; foreign/unknown404, bad query400, auth401. Старый архив/детали/согласие/удаление/72ч и схема/миграции сохранены. API build, unit112 и integration **37/37** (14,6с) прошли в `soon_test`, включая обе темы/cleanup/другое устройство/delete/страницы/микросекунды. Browser7 других сценариев + focused account1 прошли; настоящие account/logout/delete и UI cards подтверждены. Почта только локальная; свои runners остановлены. Docs `docs/dictionary/API.md`/`SCENARIO.md`. По новой команде часть включена в `Add personal dictionary cards for saved answers`; препятствий нет, новые части отдельно.

## Часть 3: выбор темы в интерфейсе, 4 октября

Angular теперь создаёт выбранную тему с главной, показывает название закреплённой версии в комнате/архиве и предлагает пустой раунд другой темы. Backend/shared/схема/миграции этой частью не менялись. Контракт части 2 используется без расширения: no body/`{}` сохраняют базовый набор, явный ID выбирает зарегистрированную тему; оба человека и личный snapshot используют закреплённые вопросы.

Root `check` прошёл (unit **99/99**), integration **36/36**, full isolated E2E **8/8**; после финального frontend CSS focused theme E2E **2/2** прошли. Прогулочный архив с другого устройства и прежние account/cleanup проверки успешны. Только `soon_test`, локальный SMTP/Mailpit без внешней доставки; свои QA-серверы остановлены. Изменения UI по новой команде пользователя включены в `Add theme selection and fresh round replay`; ops/реальные устройства/HTTPS не повторялись. Ниже — история до части 3.

## Ранее: подключение темы прогулки — готово 4 октября

Подготовка зафиксирована в `6315d69`; часть 2 по отдельной команде пользователя включена в коммит `Connect walking theme to versioned rooms`. Часть 3 выбора темы в UI ещё не начата; ниже — история прежних этапов.

- Shared задаёт `RoomThemeId`, `RoomTheme`, `ROOM_THEMES`, `CreateSessionRequest`, `CreatedSession` и строгий `validateCreateSession`. Без тела/`{}`/`everyday` сохраняется `time-ru-v1`; `walk` закрепляет `walk-ru-v1`. Недопустимые тела/поля/IDs возвращают 400 до транзакции/продления гостя, без новых строк. Неизвестная тема не подменяется базовой.
- Controller передаёт body сервису; create записывает выбранную версию и возвращает её клиенту. Схема/миграции не менялись. `QUESTION_SETS` содержит обе версии; lookup/submit принимают собственные ключи, включая защиту от prototype keys. Прежние `QUESTIONS`/`QUESTION_SET_VERSION` и опубликованные тексты сохранены.
- Invite/status/submit/results и сохранение личных ответов используют закреплённую версию. Отдельное согласие на каждый раунд, snapshot только своих ответов; архив обеих тем доступен после очистки исходных комнат и с другого устройства. TTL/приватность/immutable submission без изменений.
- Root: `check` прошёл (lint/format/strict TS/API + web build, unit **96/96**), integration **36/36** (14,4 с), затем isolated E2E **7/7** (1,6 мин). Seeded старая комната, обе темы/невалидный create/чужие IDs/пределы/шаг/два участника/архив после cleanup проверены. Только `soon_test`, последовательные runners остановлены; 3001/3002 свободны. Внешние письма/основная БД не использовались.
- Контракт: `docs/themes/API.md`; новые темы в UI — следующий этап. Неизвестная сохранённая версия не получает подставных вопросов. Препятствий нет; реальные устройства/публичный HTTPS не проверены, ops в этом этапе не повторялись.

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

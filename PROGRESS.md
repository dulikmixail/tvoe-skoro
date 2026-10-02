# Точка продолжения

Обновлено 2 октября 2026. Читать этот файл, затем релевантные `apps/api/PROGRESS.md`, `apps/web/PROGRESS.md`, `tests/PROGRESS.md`. Требования — `REQUIREMENTS.md`; не начинать MVP заново.

## Последний этап завершён локально
Пользователь разрешил подготовку к публикации и рефакторинг NestJS/Angular. Основа — `f895ad7`; по новому запросу пользователя подготовлена фиксация этапа коммитом `Refactor application architecture and prepare production deployment`. Идентификатор последней версии — в `git log -1`. Сообщения коммитов — на английском. Git remote не подключён.

## Проверка состава коммита
- Проверены все187файлов Git index, сигнатуры ключей/токенов и совпадения с локальным секретом без вывода значений: настоящих секретов и лишних артефактов нет. `.env`, `.local`, dependencies/build/test reports и IDE не входят в Git.
- Git/Docker ignore расширены для любых локальных `*.env`, ключей, dumps/архивов и browser-session файлов; безопасные `.env.example`/`production.env.example` остаются в Git. Убраны персональные абсолютные пути из двух design README. Архив дизайна оставлен как документация.
- На этом этапе код приложения не менялся; проверки54/32/6 и Docker/ops выше относятся к завершённому рефакторингу, повторно при фиксации не запускались. Новые ignore-правила и staged diff проверяются отдельно. Push не выполняется.

## Готово
- Angular22.2.1 + Nest12 + PostgreSQL17; общие типы/вопросы/валидация в `packages/shared`, русский интерфейс, «Клуб скоро». Angular/build/CLI обновлены согласованно; npmci прошёл, audit0. Lockfile пересоздан без force/legacy-peer-deps из-за старого peer-дерева.
- Backend: feature-модули guest/auth/rooms/accounts/health, инфраструктура config/database/email, common/http, AppModule/DI. Контракт createApp/API сохранён. `/api/ready` проверяет БД с ограничением времени и безопасной503; shutdown дожидается очистки перед закрытием pool.
- Frontend: core/shared/features, отдельные HTML/app.config/app.routes, семь lazy-страниц, standalone/OnPush/signals/inject. Комната разделена на RoomSessionService (доступ/сеть/polling) и RoomDraftService (формы/черновики), оба ограничены жизнью комнаты. Слушатели/подписки очищаются; дизайн и права доступа сохранены.
- ESLint для TypeScript/Angular, Prettier, EditorConfig, строгие типы всех тестов, `npm run check`. GitHub workflow подготовлен для полной последовательности проверок; фактического запуска GitHub ещё нет.
- Production: версионированный APP_IMAGE собирается вне VPS; migrate до app, readiness до Caddy, nonroot/read-only app и закрытая БД. Backup: права700/600, manifest/SHA256, явный retention; restore-check только в новой изолированной soon_test. Прокси не пишет приглашения/cookie. Инструкции — `docs/DEPLOYMENT.md`, `docs/ARCHITECTURE.md`; README/ROADMAP/ACCEPTANCE обновлены.
- Рабочий продукт: два гостя, пять вопросов, неизменяемый submit,72ч, приватность до двух submit, черновики/возврат/сеть/соседние вкладки. Email-код6цифр/10мин/5попыток/повтор60с/5писемчас, аккаунт30дней. Только отдельное согласие сохраняет собственные5ответов выбранного участия; вход ничего не импортирует. Архив/другое устройство/выход/удаление и потерянные подтверждения работают. Чужие ответы не архивируются,72ч не продлеваются; друзей/общего архива пока нет.

## Фактически проверено после рефакторинга
- npmci/audit0, lint/format/strictTStests, production API+web build, **unit54/54**. Initial web306,97kB /82,15kB передача вместо467,17/107,45. CSS/shared/migrate/localCompose менялись только форматированием; сравнение с каноническим HEAD это подтвердило.
- **Integration32/32**,14,1с после общей защиты окружения; только soon_test. Локальный SMTP sink, рестарты API, транзакции/гонки/Origin/лимиты/expiry/доступ/архив/удаление прошли.
- **E2E6/6**,1,3мин через `test:e2e:isolated`, Mailpit и собственный API/SPA3002; только soon_test. Регистрация/согласие/второй профиль/удаление/другие черновики, offline/lostsubmit/sibling/blockedstorage/полный раунд. QA3001/3002 после завершения фактически свободны.
- Docker build linux/amd64 и production runtime прошли: db→migrate→app, повтор миграции без дубликатов, readiness/nonroot/read_only/cap_drop/static/Origin403/guest204/Secure+HttpOnly host cookie, создание комнаты, безопасная503 после остановки собственной soon_test. Свои контейнеры/volumes удалены. Проверочный образ `tvoe-skoro:release-check-20261002` оставлен локально; временный smoke-script в ignored `.local/runtime-smoke`.
- Финальный `BACKUP_TEST_POSTGRES_IMAGE=postgres:17-alpine npm run test:ops` прошёл: совпадение8таблиц после восстановления, миграции/constraints/immutable-trigger/retention/corruptdump, Compose/Caddy и реальный502 без секретов в логах. Только собственные изолированные soon_test без внешних портов; fixtures удалены.
- Прежние40+16адаптивных просмотров/JSerrors0 были до рефакторинга, отдельно не повторялись. Текущий Chromium — эмуляция, не реальные телефоны.

## Локальная среда
- Основная `soon` в`tvoe-skoro-db-1` на **55432**; **5432 принадлежит другому проекту**. MainDB/чужие контейнеры не тронуты. Тесты/очистка только localsoon_test; integration и E2E последовательно. Guards запрещают main/externalDB/5432/query-overrides и очищают SMTP/PG/DOTENV окружение дочерних процессов.
- Mailpit`tvoe-skoro-mail-1`: SMTP127.0.0.1:11025, ящик18025, внешней доставки нет. `.env` сохраняет **APP_ORIGIN=http://192.168.2.80:4200**. Запуск `npm run dev`, открывать этот адрес на обоих устройствах. localhost/IP имеют разные cookie/черновики; при сменеIP обновить origin и перезапустить. Секреты/.env не включать в Git.
- Пользовательские dev3000/4200 не останавливали. QA3001/3002 остановлены; PostgreSQL/Mailpit оставлены пользователю. Старые process/sessionIDs не использовать.
- IP-лимиты в памяти одного backend, email-лимит в PostgreSQL. Scheduler и зашифрованные внешние backups не подключены: политика7дней пока инструкция. При восстановлении production учитывать отзыв сеансов и удаления после даты копии.

## Следующее
1. Выбрать VPS/SMTP по `docs/HOSTING_RESEARCH.md`, подтвердить регистрацию/оплату/исходящий SMTP для Беларуси. Alwaysdata ограничен256МБ и некоммерческим сайтом, BY не подтверждена; FirstVDS/Hostfly — платные кандидаты. Бесплатного комплекта с подтверждённой BY-доступностью не найдено. Провайдер/домен не выбраны; покупок/публикации/внешних писем не было.
2. HTTPS, настоящий почтовый ящик, зашифрованные offsitebackups+расписание, реальные Android Chrome/Samsung Internet/iOS Safari, небольшой пилот. Эти проверки не выполнены.
3. Затем друзья с взаимным принятием, тематические пятёрки и общая история только по согласию обоих. Порядок — `docs/ROADMAP.md`; контракт — `docs/registration/API.md`.

После значимого этапа кратко сохранять готовое/проверенное/оставшееся/препятствия. Не писать секреты, коды, cookie или приглашения в журнал.

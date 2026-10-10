# Публикация и резервное копирование

Подготовлено 2 октября 2026. Это инструкция для одного Linux VPS с Docker Compose, PostgreSQL 17 и публичным доменом. Провайдер и домен ещё не выбраны; реальные HTTPS, внешняя почта и мобильные устройства не проверены. Для alwaysdata нужна другая схема размещения: этот Compose рассчитан на VPS.

## Что подготовлено

- Образ содержит собранные Angular и NestJS. На сервере нет сборки Angular и установки npm-пакетов: переносим один образ с уникальным тегом версии.
- База не публикует порт наружу. Caddy обслуживает один origin, автоматически получает TLS-сертификат и доверен приложением только по `172.29.61.2/32`.
- `migrate` выполняется раньше приложения под владельцем БД `soon`; после миграций выдаёт runtime-роли `soon_app` только DML-доступ к таблицам приложения. `APP_DATABASE_PASSWORD` — отдельные32случайных байта в64hex-символах. Приложение не получает пароль владельца и не может создавать объекты, базы или роли; `schema_migrations` недоступна. На существующем volume изменения выполняются при следующем запуске мигратора, данные не пересоздаются.
- `migrate` выполняется раньше приложения. Уже применённые SQL проверяются по SHA-256; advisory lock сериализует миграторы; каждая новая миграция выполняется в транзакции. Применённые файлы нельзя редактировать — изменения схемы добавляются новым файлом.
- `/api/ready` проверяет БД. Контейнер считается готовым только после этой проверки, Caddy стартует после готовности приложения.
- Приложение работает от пользователя `node`, с read-only файловой системой, без Linux capabilities; при остановке получает время на закрытие запросов и соединений.
- HTML с nonce CSP не кешируется; Angular стили получают `ngCspNonce`, inline/eval запрещены. Хешированные JS/CSS кешируются1год immutable; Caddy включает gzip/zstd.
- Access logs отключены. В журнале Caddy удалён объект запроса и заголовки ответа, включая ошибки проксирования, чтобы пути приглашений и cookie не попадали в журналы.
- Скрипты резервного копирования проверяют принадлежность контейнера проекту, создают custom `pg_dump` с SHA-256 и manifest, проверяют восстановление исключительно в новой изолированной БД `soon_test` без опубликованных портов.

## До первой публикации

1. Подтвердить регистрацию/оплату из Беларуси у выбранного VPS и SMTP-провайдера; проверить исходящий порт 587 или 465. Не обходить ограничения страны. Сравнение — [HOSTING_RESEARCH.md](HOSTING_RESEARCH.md).
2. Нужны Docker Engine + Compose v2, Node.js 24 для служебных скриптов, SSH по ключу и место для базы, образов и минимум семи резервных копий. Для нашего небольшого пилота стартовый ориентир — 2 ГБ RAM; нагрузочный предел пока не измерен.
3. DNS A и, если используется, AAAA должны указывать на VPS. Разрешить входящие 80/443 и SSH; база и порт 3000 остаются внутри Docker. Если опубликован AAAA, IPv6 тоже должен работать.
4. Проверить отсутствие конфликта Docker-подсети `172.29.61.0/24`. При смене подсети одновременно изменить адрес Caddy и `TRUST_PROXY`; доверие всем адресам не включать.
5. Выбрать внешний зашифрованный backup storage и согласовать срок хранения до публичного пилота. Образ не включает `.env`/`.local`; секреты и резервные копии в Git не сохраняются.

## Собрать релиз вне VPS

На рабочем компьютере выполнить проверки из README. Ниже пример для Linux VPS `amd64`; для ARM VPS заменить платформу на `linux/arm64`. Не копировать образ macOS/ARM на `amd64` без выбора платформы.

```sh
mkdir -p .local/releases
chmod 700 .local .local/releases
SOON_RELEASE=$(git rev-parse --short=12 HEAD)
docker build --platform linux/amd64 -t "tvoe-skoro:$SOON_RELEASE" .
docker image save -o ".local/releases/tvoe-skoro-$SOON_RELEASE.tar" "tvoe-skoro:$SOON_RELEASE"
tar -cf ".local/releases/tvoe-skoro-$SOON_RELEASE-ops.tar" compose.prod.yaml deploy scripts migrations
```

Собирать из чистой зафиксированной версии; тег не переиспользовать. Образ можно хранить в закрытом registry по digest вместо переноса архива. Сохранить предыдущий рабочий образ для отката, не очищать его автоматически.

По SSH перенести оба архива на свой VPS. Команды ниже выполняются на VPS в отдельном каталоге проекта, например `/opt/tvoe-skoro`; существующая `.local` при распаковке сохраняется.

```sh
tar -xf tvoe-skoro-RELEASE-ops.tar
docker image load -i tvoe-skoro-RELEASE.tar
mkdir -p .local
chmod 700 .local
cp deploy/production.env.example .local/production.env
chmod 600 .local/production.env
```

Заменить `RELEASE` в именах файлов конкретной версией. Редактировать `.local/production.env` локально на сервере: `APP_IMAGE=tvoe-skoro:конкретный-тег`, `DOMAIN=домен.без.протокола`. Не пересоздавать файл с секретами при обновлениях.

Один раз при первичной настройке создать три независимых случайных секрета без вывода в терминал:

```sh
node --input-type=module -e '
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
const path = ".local/production.env";
let text = await readFile(path, "utf8");
text = text.replace(/^POSTGRES_PASSWORD=.*$/m, "POSTGRES_PASSWORD=" + randomBytes(32).toString("hex"));
text = text.replace(/^APP_DATABASE_PASSWORD=.*$/m, "APP_DATABASE_PASSWORD=" + randomBytes(32).toString("hex"));
text = text.replace(/^AUTH_CODE_SECRET=.*$/m, "AUTH_CODE_SECRET=" + randomBytes(32).toString("hex"));
await writeFile(path, text, { mode: 0o600 });
console.log("Три независимых секрета записаны в закрытый файл.");
'
```

`POSTGRES_PASSWORD` здесь hex, поэтому не требует URL-экранирования при сборке `DATABASE_URL`. Произвольный пароль с `@`, `:`, `/`, `%` так подставлять нельзя. Смена переменной не меняет пароль уже созданной PostgreSQL — ротация выполняется отдельно и согласованно. `AUTH_CODE_SECRET` должен оставаться постоянным между перезапусками.

Для регистрации заполнить SMTP-поля по [инструкции почты](registration/EMAIL.md). Для 587: `SMTP_SECURE=false`, обязательный STARTTLS; для 465: `SMTP_SECURE=true`. TLS-проверки не отключать. Пароль с `$` записать в env-файл в одинарных кавычках, чтобы Compose не интерполировал символы. До подключения почты оставить SMTP-поля пустыми: гостевой сценарий работает, запрос кода вернёт понятную недоступность.

Файл окружения содержит секреты; не выводить его, полный `docker compose config`, `docker inspect` приложения или dump в чат/журнал. Для проверки синтаксиса использовать только `config --quiet`. Docker и владелец сервера имеют доступ к конфигурации контейнеров — доступ к daemon и SSH ограничить администраторами.

## Первый запуск

```sh
docker compose --env-file .local/production.env -f compose.prod.yaml config --quiet
docker compose --env-file .local/production.env -f compose.prod.yaml up -d --wait
docker compose --env-file .local/production.env -f compose.prod.yaml ps
```

Compose ожидает PostgreSQL → успешные миграции → готовность приложения → Caddy. При ошибке миграции приложение не запускается. Приложение получает строго `https://DOMAIN` как `APP_ORIGIN`; IP, другой домен и localhost не заменяют его.

Затем проверить `https://ваш-домен/api/ready`, гостевой раунд в двух профилях, приватность ответов до двух submit, возврат после перезапуска, реальный код в выбранном почтовом ящике, сохранение/выход/удаление личной записи. Проверить `Secure`, `HttpOnly`, `Path=/` у production cookie и отказ POST с чужим Origin. Не публиковать снимки cookie, кодов, ответов и приглашений.

`unhealthy` означает отказ готовности; Docker сам не перезапускает процесс только из-за этого статуса. Сначала установить причину (БД, миграция, память, диск). `restart: unless-stopped` применяется к завершению процесса, не заменяет мониторинг. Для внешнего мониторинга достаточно `/api/ready` без URL комнат, персональных данных и сторонней аналитики.

## Обновление и откат

Обновление требует короткого окна обслуживания. Сохранить прежний `APP_IMAGE` и не удалять старый образ. Загрузить новый образ, изменить только `APP_IMAGE` в закрытом env-файле, затем:

```sh
docker compose --env-file .local/production.env -f compose.prod.yaml stop app
node scripts/backup-db.mjs
# Подставить путь созданной копии, напечатанный предыдущей командой.
node scripts/restore-check.mjs --backup .local/backups/soon-DATE-ID.dump
docker compose --env-file .local/production.env -f compose.prod.yaml up --force-recreate --no-deps --abort-on-container-exit --exit-code-from migrate migrate
docker compose --env-file .local/production.env -f compose.prod.yaml up -d --wait
```

Не продолжать после неудачного backup, restore-check или миграции. При первом запуске база ещё пустая и `schema_migrations` отсутствует — backup-скрипт предназначен для уже инициализированного приложения.

Откат приложения: вернуть предыдущий `APP_IMAGE`, убедиться, что прежняя версия совместима с текущей схемой, затем `up -d --no-deps --wait app`. Это не откатывает SQL. Новые миграции сначала делать совместимыми с текущей и предыдущей версиями (добавить поле → перевести код → удалять поле отдельным поздним релизом). Не удалять строки `schema_migrations` и не редактировать старый SQL ради отката.

Если нужна именно прежняя схема/данные, это отдельное восстановление после остановки записи: развернуть новый PostgreSQL 17 volume, проверить восстановление, перенести только подтверждённую копию и переключить приложение. Записи после времени копии будут потеряны; перед таким восстановлением зафиксировать ожидаемые потери и отдельный backup текущего состояния. Перед переключением также отозвать восстановленные сеансы/запросы кодов и сверить удаления после даты копии: восстановление не должно возвращать отозванный доступ или удалённый архив. Эта процедура восстановления production ещё не проверена. Скрипт `restore-check` намеренно не умеет перезаписывать основную `soon`; автоматического разрушительного отката нет.

## Резервные копии

Рекомендуемая начальная политика для пилота: одна копия каждый день, хранение семь дней, проверка восстановления после каждого релиза и хотя бы раз в месяц. При таком графике потенциально теряется до суток записей. Внешние копии содержат персональные данные и хеши сессий; удалить в основной БД не означает немедленно удалить из backup.

```sh
node scripts/backup-db.mjs
node scripts/restore-check.mjs --backup .local/backups/soon-DATE-ID.dump
```

Backup сохраняется только в `.local/backups` или его дочернем каталоге (`--directory .local/backups/daily`). Каталог закрыт правами 700, dump и manifest — 600. В manifest нет ответов, email, cookie, приглашений и паролей: только версия формата, имя БД, размер, время, SHA-256 и контрольные суммы миграций. Сам dump приватен и содержит реальные данные.

Копия создаётся согласованным custom `pg_dump`; успех означает проверку чтения архива, не доказательство восстановления. Не запускать backup параллельно с изменением схемы/миграциями: manifest сверяет закреплённые контрольные суммы миграций. `restore-check` проверяет SHA-256, восстанавливает в новую `soon_test` одним transaction с `--exit-on-error`, сверяет миграции/constraints и удаляет только свой контейнер и volume. До восстановления принимаются только собственные доверенные копии: PostgreSQL dump исполняет SQL источника.

По умолчанию старые файлы не удаляются. Явное включение хранения семь дней:

```sh
node scripts/backup-db.mjs --directory .local/backups/daily --prune --retain-days 7
```

Очистка запускается только после новой успешной копии. Она удаляет только старые файлы с точным именем проекта и валидным matching manifest/checksum внутри указанного закрытого каталога; не ходит в соседние каталоги, не следует symlink, не удаляет посторонние или повреждённые файлы. Не заменять это командой удаления всех файлов по возрасту.

Для ежедневного запуска использовать scheduler VPS с рабочим каталогом проекта и точными путями Node. Уведомление должно содержать статус/время, без dump и env. Сначала выполнить весь сценарий вручную. При ошибке проверить свободное место и доступность PostgreSQL; не очищать volumes.

Копия на том же VPS не защищает от потери сервера. После успешного backup передавать dump + manifest в закрытое внешнее хранилище с клиентским шифрованием (например, [restic](https://restic.net/) с отдельным паролем), сроком хранения семь дней и доступом только администратора. Пароль и доступ к хранилищу хранить отдельно от VPS; `.local/production.env` также нужен для восстановления, его хранить отдельной зашифрованной копией. Провайдер внешних копий и scheduler пока не подключены; без них политика остаётся инструкцией, а не действующим ежедневным backup.

Не делать `docker compose down --volumes` на production и не менять major PostgreSQL поверх существующего volume. Смена 17.x на следующую major требует отдельной миграции базы и проверки восстановления.

## Фактически проверено локально

2 октября 2026: `BACKUP_TEST_POSTGRES_IMAGE=postgres:17-alpine node scripts/test-backup-roundtrip.mjs` прошёл на PostgreSQL 17 из существующего локального образа. Исходник и восстановление — два собственных изолированных контейнера без сети/портов, только `soon_test`. Все восемь таблиц совпали по отпечаткам; checksum миграций, constraints и триггер неизменяемых ответов сохранены. Проверены отказ повреждённого dump и граница retention: посторонний файл сохранён. Временные контейнеры, volumes, копии и конфигурация удалены. Основная `soon`, её `soon_test` и чужой порт 5432 не использовались.

`node scripts/test-proxy-config.mjs` также прошёл: production Compose и Caddyfile валидны; принудительный реальный 502 в отдельном Caddy без сети/портов не оставил тестовое приглашение и cookie ни в stdout, ни в stderr журнала. HTTPS при этой проверке не использовался.

Production Docker build для `linux/amd64` прошёл с текущим lock-файлом и Angular 22.2.1. Проверенный локальный image `tvoe-skoro:release-check-20261002` занимает 67,0 MiB по `docker image inspect`. Отдельный smoke в закрытой внутренней Docker-сети с `soon_test`, без host ports/SMTP, подтвердил порядок db→migrate→app, повтор миграции без дубликатов, готовность контейнера, nonroot/read-only/drop capabilities, Angular static, правильный/чужой Origin, production Secure/HttpOnly cookie и создание комнаты. Остановка исключительно тестовой БД дала `/api/ready`503 без DSN в ответе. Все контейнеры и volumes smoke удалены; пользовательские базы/процессы не использовались. Этот локальный тест не заменяет публичный HTTPS и устройства.

Публичный DNS/HTTPS, реальные исходящие SMTP, внешний storage, ежедневный scheduler, восстановление production на VPS и реальные Android/iOS остаются непроверенными.

10 октября2026: `npm run test:ops` повторно прошёл на закреплённых multiarch image digests. Новый автоматизированный `scripts/test-runtime.mjs` собирает свежий productionimage, поднимает закрытую сеть с собственной soon_test без hostports, проверяет least-privilege role и отказ DDL, миграции/replay, готовность/hardening, CSPnonce/HTMLno-store/gzip/immutable, cookie/Origin, forwardedIPlimit и безопасную503 после остановки только тестовой БД. Backup roundtrip8таблиц и proxy502privacy также прошли; временные ресурсы удалены. Скрипт включён в `test:ops` и подготовленный CI, удалённый CI ещё не выполнялся.

## Первичные источники

- [PostgreSQL 17: pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html): согласованный snapshot и custom format; [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html): transactional restore и доверие источнику SQL.
- [Docker: порядок запуска Compose](https://docs.docker.com/compose/how-tos/startup-order/) и [сохранение образа](https://docs.docker.com/reference/cli/docker/image/save/).
- [Официальный PostgreSQL image](https://hub.docker.com/_/postgres): текущий тег 17.11-alpine, volume версии 17.
- [Caddy: automatic HTTPS](https://caddyserver.com/docs/automatic-https), [reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [фильтрация журнала](https://caddyserver.com/docs/caddyfile/directives/log).
- [Docker: интерполяция env](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/).

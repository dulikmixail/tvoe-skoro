# Размещение на Northflank

В Developer Sandbox используются два сервиса (`build` и `app`), одно задание `migrate` и приватный PostgreSQL. Один контейнер обслуживает Angular и NestJS на HTTPS-адресе, выданном Northflank. Квоты и использование ресурсов видны в настройках команды. [Тарифы Northflank](https://northflank.com/pricing).

## Сборка из GitHub

Подключить `dulikmixail/tvoe-skoro` к GitHub App Northflank. Создать build service `build` с этим репозиторием, режимом `External triggers`, контекстом `/` и Dockerfile `/Dockerfile`. Сборками управляет workflow. [Интеграция GitHub](https://northflank.com/docs/v1/application/getting-started/link-your-git-account).

## База и миграции

1. Создать `tvoe-skoro` в Northflank Cloud в доступном регионе Developer Sandbox. Создать addon `postgres` с PostgreSQL 17, одной репликой, минимальным бесплатным ресурсом и постоянным диском. Включить TLS, оставить доступ `Private`. В `Advanced` задать имя базы `soon`. [PostgreSQL на Northflank](https://northflank.com/docs/v1/application/databases-and-persistence/deploy-databases-on-northflank/deploy-postgresql-on-northflank).
2. Создать runtime secret group `database` по [database.env.example](../deploy/northflank/database.env.example). Связать внутренние `HOST` и `PORT` PostgreSQL с группой под именами `NF_POSTGRES_HOST` и `NF_POSTGRES_PORT`. Для `APP_DATABASE_PASSWORD` один раз сгенерировать 32 случайных байта в hex-формате, например через `openssl rand -hex 32`, и сохранить значение в группе. Этот пароль используется при следующих запусках миграций. [Переменные и секреты](https://northflank.com/docs/v1/application/secure/inject-secrets).
3. Создать manual job `migrate` с одним запуском одновременно, командой `node scripts/migrate-production.mjs` и настройкой `Run on image change → Never`. Для `POSTGRES_URI_ADMIN` и `ADMIN_USERNAME` создать отдельную runtime secret group `migration-admin`, ограниченную job `migrate`. Job также получает `APP_DATABASE_PASSWORD` из `database`. Загрузить [migrate.env.example](../deploy/northflank/migrate.env.example) в runtime variables задания. [Связь addon с секретами](https://northflank.com/docs/v1/application/databases-and-persistence/connect-database-secrets-to-workloads).

## Сайт

1. Создать deployment service `app`, одна реплика `nf-compute-10` (256 МБ). Образ устанавливается workflow. Загрузить [app.env.example](../deploy/northflank/app.env.example) в runtime variables. Сервис наследует `database`. Для `AUTH_CODE_SECRET` один раз сгенерировать отдельное случайное значение тем же способом и сохранить его между релизами.
2. Задать один публичный HTTP-порт `3000`, readiness probe `GET /api/ready` на порту `3000`, интервал 15 с и таймаут 5 с. Установить выданный платформой HTTPS-адрес `*.code.run` в `APP_ORIGIN` без завершающего слеша. [Публичные порты Northflank](https://northflank.com/docs/v1/application/network/configure-ports).
3. `TRUST_PROXY=northflank` использует `X-Envoy-External-Address` для лимитов IP. Этот режим рассчитан на публичный ingress Northflank и изолированный проект с доверенными внутренними workloads. [Сеть Northflank](https://northflank.com/docs/v1/application/network/networking-on-northflank).
4. Проверить главную страницу и `GET /api/ready` по HTTPS. Интеграционные проверки гостевой cookie и раунда в двух браузерных профилях запускать только на `soon_test`. Для входа по email понадобятся данные SMTP-отправителя и проверка доставки. [Настройка SMTP](registration/EMAIL.md).

## Тестовые письма через Mailtrap

1. В Mailtrap откройте **Email Testing → Sandboxes → ваш sandbox → Integration → SMTP**. Скопируйте **Username** для `SMTP_USER` и **Password** для `SMTP_PASS`. [Инструкция Mailtrap](https://docs.mailtrap.io/email-sandbox/setup/sandbox-smtp-integration).
2. В тестовом проекте `tvoe-skoro` откройте **app → Configure → Environment → Runtime variables**. Добавьте к существующим переменным настройки из [mailtrap-sandbox.env.example](../deploy/northflank/mailtrap-sandbox.env.example). Подставьте имя пользователя и пароль в редакторе Northflank и сохраните настройки с перезапуском сервиса. [Runtime variables в Northflank](https://northflank.com/docs/v1/application/run/inject-runtime-variables).
3. После запуска откройте на сайте «Войти по email» и запросите код на `tester@example.com`. Письмо появится во входящих выбранного sandbox. Введите код на сайте, чтобы проверить вход.

Для боевой среды используйте значения `SMTP_*` почтового провайдера, который доставляет письма пользователям.

## Telegram в тестовом контуре

1. В [@BotFather](https://t.me/BotFather) создайте или выберите тестового бота. В **Bot Settings → Configure Mini App** включите **Main Mini App** с адресом `https://p01--app--jrfkhc72sfxf.code.run/mini-app`. [Настройка Mini App](https://core.telegram.org/bots/webapps#launching-the-main-mini-app).
2. Откройте настройки этого бота **Login Widget → Allowed URLs**. Добавьте `https://p01--app--jrfkhc72sfxf.code.run` и `https://p01--app--jrfkhc72sfxf.code.run/api/auth/telegram/callback`. Сохраните **Client ID** и **Client Secret** для входа с сайта. [Telegram Login](https://core.telegram.org/bots/telegram-login#registering-your-allowed-urls).
3. После деплоя с миграцией `004_telegram_auth.sql` добавьте переменные из [telegram.env.example](../deploy/northflank/telegram.env.example) к **app → Configure → Environment → Environment variables**. Подставьте **Bot Token** в `TELEGRAM_BOT_TOKEN`, а **Client ID** и **Client Secret** из Login Widget в `TELEGRAM_CLIENT_ID` и `TELEGRAM_CLIENT_SECRET`. Сохраните с перезапуском. Используйте редактор Northflank для настоящих значений. [Переменные Northflank](https://northflank.com/docs/v1/application/secure/inject-secrets).
4. В приложении Telegram откройте бота и нажмите **Launch app**. Убедитесь, что после запуска открывается главная, а в меню есть «Мои ответы». Затем в отдельном браузере откройте `/login` на тестовом сайте и нажмите **«Войти через Telegram»**. Один Telegram-пользователь должен видеть одни и те же сохранённые ответы в обоих клиентах.

Связь двух способов входа строится по Telegram ID. Почтовые аккаунты продолжают открываться по своему адресу. Telegram Login запрашивает базовый профиль, приложение хранит только Telegram ID. Веб-страница Telegram, встроенная во фрейм на `web.telegram.org`, потребует отдельной поддержки браузерных cookie и политики фреймов. Для текущей проверки откройте Mini App в установленном Telegram.

## Автодеплой

Создать workflow `deploy-from-github` из [deploy-from-github.json](../deploy/northflank/deploy-from-github.json). В `Settings` настроить Git push-триггер с reference `push`, репозиторием `dulikmixail/tvoe-skoro` и правилом ветки `test`. Выбрать `Concurrency policy → Queue`, чтобы несколько push обрабатывались последовательно. [Настройки workflow](https://northflank.com/docs/v1/application/release/configure-workflows).

Push в `test` собирает точный SHA из события GitHub. Workflow передаёт этот образ в `migrate` и после успешного выполнения выпускает его в `app`. При ошибке сборки или миграций публикация останавливается; текущий сервис продолжает работать. Результат и использованный коммит видны в Workflows и в Deployments сервиса. Для ручного повтора в `Run` выбрать `test` и нужный коммит в параметрах Git-триггера.

Миграции должны сохранять совместимость с ещё работающей версией. Перед обновлением с изменением схемы сделать резервную копию. Срок хранения и восстановление проверить до публичного пилота. Для отдельного ручного запуска `migrate` предусмотрен [apply-migrations.json](../deploy/northflank/apply-migrations.json).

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

После пуша дождитесь **Success** у `deploy-from-github` и **Running** у `app`. Workflow применяет миграцию `004_telegram_auth.sql` перед обновлением сайта. Готовность сервиса можно проверить отдельным запросом с ожидаемым ответом `{"status":"ok"}`. [Готовность тестового сайта](https://p01--app--jrfkhc72sfxf.code.run/api/ready).

### 1. Откройте мини-приложение BotFather

1. В установленном Telegram откройте официальный **@BotFather** с галочкой и нажмите **Open / Открыть** рядом с полем сообщения или **Open App / Открыть приложение** в профиле. Должен появиться экран **My bots**. Можно открыть его по прямой ссылке. [Открыть мини-приложение BotFather](https://t.me/BotFather?startapp).
2. Выберите тестового бота в **My bots**. Если бота ещё нет, нажмите **Create a New Bot**, задайте **Bot name** (например, «Твоё скоро · тест») и свободный **Username** с окончанием `bot`, например `tvoe_skoro_test_bot`. Нажмите **Create Bot**. В чате BotFather бота также можно создать командой `/newbot`. [Создание бота](https://core.telegram.org/bots/features#creating-a-new-bot).
3. На карточке бота найдите **Token** и его кнопку **Copy**. Для `TELEGRAM_BOT_TOKEN` нужно полное значение, включая часть до двоеточия. [Скриншоты карточки и списка ботов](https://billandgo.app/manual/console/).

### 2. Настройте запуск Mini App

1. На карточке бота в блоке **Settings** нажмите **Mini Apps**, затем **Main App**. В поле **Enter URL** вставьте этот HTTPS-адрес целиком, с `/mini-app` на конце.

   ```text
   https://p01--app--jrfkhc72sfxf.code.run/mini-app
   ```

2. При желании выберите **Fullsize** в **Launch Mode** для открытия на всю доступную высоту. Нажмите **Save**. В списке **Mini Apps** у **Main App** должен появиться статус **Enabled**. [Скриншот меню BotFather](https://billandgo.app/help/telegram-mini-apps.jpg) · [Поля Main App](https://reze-cards.cc/docs/getting-started).
3. Найдите своего бота по username и нажмите на его имя в шапке чата, чтобы открыть профиль. Там появится **Open App / Открыть приложение**. Прямая ссылка для запуска выглядит как `https://t.me/<username_бота>?startapp`. Подставьте username своего бота без `@`. [Запуск Main Mini App](https://core.telegram.org/bots/webapps#launching-the-main-mini-app).

В командном интерфейсе BotFather тот же параметр находится по пути **`/mybots` → ваш бот → Bot Settings → Configure Mini App → Enable Mini App**. [Путь через команды](https://core.telegram.org/bots/webapps#recent-changes).

#### Кнопка запуска в чате

1. В карточке бота в BotFather откройте **Settings → Mini Apps → Menu Button**.
2. В **Enter URL** вставьте `https://p01--app--jrfkhc72sfxf.code.run/mini-app`, а в **Enter Title** введите `Твоё скоро`. Нажмите **Save**.
3. Вернитесь в чат своего бота. Если вместо поля сообщения видите **Start / Начать**, нажмите эту кнопку. Кнопка **«Твоё скоро»** появится рядом с полем сообщения. [Кнопка меню Mini App](https://core.telegram.org/bots/webapps#launching-mini-apps-from-the-menu-button).

### 3. Настройте Telegram Login для сайта

1. В мини-приложении BotFather вернитесь к карточке **того же бота** и откройте **Settings → Login Widget** (в некоторых версиях **Web Login**). Если видите кнопку **Switch to OpenID Connect Login**, нажмите её и подтвердите переключение для тестового бота. Экран нового режима показывает **Client ID**, **Client Secret** и настройки адресов. Если перед вами меню с одной настройкой домена в чате, откройте мини-приложение BotFather по ссылке из шага 1. [Telegram Login](https://core.telegram.org/bots/telegram-login#registering-your-allowed-urls) · [Переключение на OpenID Connect](https://supabase.com/docs/guides/self-hosting/self-hosted-custom-oauth-providers#step-2-register-the-redirect-url).
2. В **Allowed URLs** добавьте полный адрес возврата через **Add a Redirect URI**. Если есть общая кнопка **Add an Allowed URL**, откройте её и выберите тип записи. Для **Trusted Origins** можно указать базовый адрес сайта. [Поля Redirect URIs и Trusted Origins](https://wordpress.org/plugins/sign-in-with-telegram/#installation).

   | Поле | Значение |
   | --- | --- |
   | **Redirect URIs** | `https://p01--app--jrfkhc72sfxf.code.run/api/auth/telegram/callback` |
   | **Trusted Origins** | `https://p01--app--jrfkhc72sfxf.code.run` |

3. Сохраните адрес возврата в точности, без завершающего слеша. Скопируйте **Client ID** и **Client Secret** с экрана **Login Widget**. В **Advanced**, если открыт этот раздел, выберите **RS256**. Сейчас сервер проверяет токены с этим алгоритмом. [Подпись токенов Telegram Login](https://core.telegram.org/bots/telegram-login#signing-algorithm).

### 4. Передайте настройки сервису app

1. Откройте в Northflank **tvoe-skoro → Services → app → Configure → Environment**. В блоке **Environment variables** выберите **Env**. Если Northflank просит пароль для редактирования, введите пароль Northflank. [Открыть Environment сервиса app](https://app.northflank.com/t/dulikmixail2s-team/project/tvoe-skoro/services/app/environment).
2. Допишите строки из [telegram.env.example](../deploy/northflank/telegram.env.example) в конец существующих переменных. Подставьте значения в редакторе Northflank.

   | Перемення | Где взять значение |
   | --- | --- |
   | `TELEGRAM_BOT_TOKEN` | **Token** на карточке бота. Это поле включает автоматический вход в Mini App. |
   | `TELEGRAM_CLIENT_ID` | Числовой **Client ID** из **Login Widget**. |
   | `TELEGRAM_CLIENT_SECRET` | **Client Secret** из **Login Widget**. |

   Для запуска Mini App достаточно `TELEGRAM_BOT_TOKEN`. Для кнопки входа на сайте добавьте обе переменные из **Login Widget** за одно сохранение. Вносите секреты напрямую в Northflank. [Runtime variables в Northflank](https://northflank.com/docs/v1/application/secure/inject-secrets#runtime-variables).
3. Сохраните настройку с перезапуском. Если редактор сохранил изменения без перезапуска, откройте **app** и нажмите **Rollout restart**. Дождитесь **Running, 1/1**. Перезапуск применяет переменные к уже развёрнутому коммиту. [Перезапуск сервиса](https://northflank.com/docs/v1/application/getting-started/build-and-deploy-your-code#combined-service-controls).

### 5. Проверьте два входа

1. В установленном Telegram откройте профиль своего бота и нажмите **Open App / Открыть приложение**. Если Telegram покажет диалог запуска, подтвердите. Должна открыться главная «Твоё скоро», а в шапке появится **«Мои ответы»**.
2. В обычном браузере откройте страницу входа и нажмите **«Войти через Telegram»**. После подтверждения входа Telegram вернёт вас на тестовый сайт. Выберите тот же аккаунт Telegram, чтобы увидеть тот же архив ответов. [Страница входа](https://p01--app--jrfkhc72sfxf.code.run/login).

| Если видите | Что проверить |
| --- | --- |
| В профиле бота нет **Open App** | Откройте **Mini Apps → Main App** именно этого бота и проверьте, что URL сохранён и статус **Enabled**. |
| Mini App просит открыть его из профиля бота или предлагает перезапуск | Закройте окно приложения и откройте заново кнопкой **Open App**. Сверьте полный адрес с `/mini-app` и `TELEGRAM_BOT_TOKEN` этого бота в сервисе `app`. При открытии `/mini-app` напрямую в обычном браузере просьба открыть приложение из Telegram ожидаема. |
| На сайте нет кнопки входа через Telegram | Откройте [статус Telegram Login](https://p01--app--jrfkhc72sfxf.code.run/api/auth/telegram/options). При `{"web":false}` добавьте пару `TELEGRAM_CLIENT_ID` и `TELEGRAM_CLIENT_SECRET` и примените её перезапуском. При `{"web":true}` обновите страницу входа. |
| Telegram отклоняет адрес возврата | В **Login Widget → Redirect URIs** проверьте точное совпадение полного HTTPS-адреса callback из шага 3. |

Mini App рассчитан на запуск в установленном Telegram. Для входа в браузере используйте страницу сайта `/login`. Связь между этими входами строится по Telegram ID. Почтовый аккаунт открывается отдельно по своему адресу.

## Автодеплой

Создать workflow `deploy-from-github` из [deploy-from-github.json](../deploy/northflank/deploy-from-github.json). В `Settings` настроить Git push-триггер с reference `push`, репозиторием `dulikmixail/tvoe-skoro` и правилом ветки `test`. Выбрать `Concurrency policy → Queue`, чтобы несколько push обрабатывались последовательно. [Настройки workflow](https://northflank.com/docs/v1/application/release/configure-workflows).

Push в `test` собирает точный SHA из события GitHub. Workflow передаёт этот образ в `migrate` и после успешного выполнения выпускает его в `app`. При ошибке сборки или миграций публикация останавливается; текущий сервис продолжает работать. Результат и использованный коммит видны в Workflows и в Deployments сервиса. Для ручного повтора в `Run` выбрать `test` и нужный коммит в параметрах Git-триггера.

Миграции должны сохранять совместимость с ещё работающей версией. Перед обновлением с изменением схемы сделать резервную копию. Срок хранения и восстановление проверить до публичного пилота. Для отдельного ручного запуска `migrate` предусмотрен [apply-migrations.json](../deploy/northflank/apply-migrations.json).

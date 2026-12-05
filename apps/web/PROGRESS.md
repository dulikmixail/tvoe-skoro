# Frontend: точка продолжения

## Telegram — 5 декабря

- В карточке приглашения добавлена кнопка «Поделиться в Telegram» для Mini App и для браузеров без Web Share. Из Mini App выбор чата открывается через SDK Telegram. В обычном браузере с Web Share открывается системное меню. Копирование доступно в каждом режиме. Проверено в Playwright, включая ширину 320 px.
- Добавлены старт `/mini-app` для установленного Telegram и кнопка «Войти через Telegram» на сайте при включённом Telegram Login. Обе точки ведут в существующее Angular-приложение. В Playwright с тестовыми данными проверены открытие Mini App, аккаунт после перезагрузки и отмена веб-входа. Реальный клиент Telegram ждёт настройки бота и HTTPS-деплоя.

## Реальный Android — 4 ноября

- После прогона пользователь подтвердил принудительную чёрную тему в настройках Samsung Internet; обход в приложении не требуется. Дальнейшие Android-проверки — только Chrome; Samsung повторно не запускать без отдельного запроса.
- Samsung SM-S938B/Android 17: Chrome 156.0.8078.75 и Samsung Internet 30.0.5.27 (Chromium 143.0.7499.194), по **14/14 PASS** на настоящем устройстве. Native keyboard/input, касания/drag, закрытие вкладки, черновик/офлайн, background/resume, две темы, общий результат, вход/consent, архив/словарик/история. Viewport 384 CSS px, без эмуляции; overflow/JS errors/CSP violations не обнаружены.
- Выбор темы сохраняется в обоих браузерах. Samsung при текущем собственном режиме визуально затемняет светлую палитру даже при `data-theme="light"`/светлых computed CSS; настройки не переключались. Подробности и границы — [отчёт](../../docs/ANDROID_QA_2026-11-04.md). Код приложения не менялся; `npm run build` PASS на Node 24.22.2. Данные/вкладки/временные серверы/USB mappings очищены. iOS Safari и публичный HTTPS ещё не проверены.

## Alias без /index — завершено 4 ноября

- @soon/shared в корневом tsconfig указывает на packages/shared/src вместо явного index.ts. Правило коротких directory imports закреплено в CODE_QUALITY; компоненты/сервисы/шаблоны не менялись. Node 24.22.2: полный `npm run check` PASS, unit **324/324**, production Angular build PASS; integration **44/44 PASS** в soon_test. Полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test; Mailpit локальный без relay, снимки/traces/video отключены. Временный API остановлен runner. Регламент и журналы обновлены; этап завершён. Оба этапа включены по просьбе пользователя в коммит `Extract archive reads and simplify shared imports` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Реальные устройства/HTTPS не повторялись.

## Читаемость тестов — 4 ноября

- Общие `deferred<T>()` и фабрика PersonalAnswers перенесены в tests/support; F10 account-page fixture использует общую фабрику без Angular-зависимостей. Длинные dictionary/history/accounts/themes/two-participants E2E разделены на test.step с прежними действиями, утверждениями, управляемыми часами/сетью и cleanup. Рабочие компоненты/сервисы, настройка Angular DI и зависимости не менялись.
- Node 24.22.2: затронутые unit **68/68 PASS** до и после helpers; полный `npm run check` PASS, unit **324/324**, затем полный isolated E2E **39/39 PASS** только в soon_test. AST-сверка действий/утверждений и 14 сравнений данных фабрик совпали. README/аудит/журналы обновлены; этап завершён. По просьбе пользователя этап включён в коммит `Improve test readability with shared fixtures and E2E steps` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Integration/ops/реальные устройства/HTTPS не повторялись.

## F12: проверяемые правила качества — 31 октября

- Новые unit настоящего ESLint проверяют Promise-правила web/API, import boundaries и существующее требование private writable service signals: публичный/protected сигнал отклоняется, private/read-only API разрешён. Shared запрещает собственный публичный index и DOM globals, включая globalThis; браузерные API в web и локальные параметры разрешены. Компоненты/сервисы Angular не менялись; node:test/Reactive Forms/зависимости сохранены.
- Регламент уточняет актуальность await/catch/finally, обработку rejection у void и выбор поведения по типам/кодам ошибок. Полный `npm run check` PASS, unit **322/322**; последовательно integration **43/43** и полный isolated E2E **39/39 PASS** в `soon_test`, Mailpit локальный без relay, снимки/traces/video отключены. API остановлены runners. Shared-валидация сохранена по результатам 19 330 сравнений, включая точную диагностику и порядок ответов. F12 завершён; по просьбе пользователя этап включён в коммит `Strengthen lint policies and simplify submission validation` 1 ноября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. Далее F05.

## F10, часть 2: проверки словарика и истории — 31 октября

- DictionaryStateService покрыт **14 unit**, HistoryStateService — **22 unit**. Общий fixture создаёт настоящие AccountService и DictionaryNavigationStateService через публичные Angular application/DI API с реальным effect scheduler; управляются только HTTP Subjects, параметры маршрута, browser events/rAF и время. Правила access/generation/TTL не дублируются заглушками.
- Проверены подтверждение доступа и ошибки сверки, debounce 300мс/фильтры, исторические/invalid IDs, смена маршрутов, поздние success/error, cursor retry/404, дедупликация, несовместимые version/wording/scale истории, warm snapshot и реальный TTL/replay, частичный retry, source navigation/restore callbacks, same-owner refresh, новый владелец, logout и destroy. Все **36/36 PASS** на исходном рабочем коде; новых дефектов в этих сценариях не выявлено, сервисы/компоненты не менялись.
- Финальный `npm run check` PASS, unit **287/287**; целевые dictionary/history E2E **5/5 PASS** в `soon_test`, Mailpit локальный без relay, снимки/traces/video отключены, API остановлен runner. Полный E2E после 39/39 части 1 не повторялся: менялись только тесты/документы. Integration/ops/реальные устройства/HTTPS не повторялись; API/SQL/формат хранения/зависимости прежние.
- Часть 2 завершена, согласованный F10 закрыт. Журналы, аудит и архитектура актуализированы; по просьбе пользователя этап включён в коммит `Test dictionary and history state transitions` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. Следующие этапы — F11/F12 и небольшой F05; optional helpers отдельно.

## F10, часть 1: проверки состояния комнаты — 31 октября

- Добавлены 26 unit настоящего RoomSessionService: один активный запрос, 5→10→30с и сброс backoff, Retry-After seconds/date, hidden/visible/online, results retry/stop, expiry/недоступность, очистка listeners/таймеров, поздние state/results/submit, смена identity, redaction, потерянная отправка/reconciliation и отложенные storage hints. Используются публичные createApplication/createEnvironmentInjector и настоящий effect scheduler; API/browser/time подменяются на границах, без приватных Angular API/новых зависимостей.
- Baseline **24 PASS/2 FAIL** выявил два дефекта: online начинал запрос в скрытой вкладке, storage hint терялся во время busy submit. Последний подтверждён настоящим server save + native storage event + удержанным 429 в E2E: после Retry-After ожидался GET, получено 0. Исправлены только проверка visibility и учёт busy вместе с refreshing; readonly состояние, таймеры, OnDestroy, формы и API сохранены.
- После исправления unit **26/26**, focused recovery E2E **5/5**, финальный check unit **251/251** и полный isolated E2E **39/39** (1,8 мин) PASS. Только `soon_test`, Mailpit локальный без relay; снимки/traces/video отключены. Integration/ops/реальные устройства/HTTPS не повторялись, сервер/SQL/формат хранения не менялись.
- Часть 1 F10 завершена, по просьбе пользователя этап включён в коммит `Test room session transitions and fix refresh triggers` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. Следующая часть F10 — DictionaryStateService/HistoryStateService; весь F10 закрытым не отмечать. Журналы, аудит, архитектура и приёмка актуализированы.

## F13: гостевой bootstrap между вкладками — 30 октября

- Подтверждена гонка fallback: при одновременном старте обе вкладки видели только свой localStorage ticket=1 и начинали HTTP. Ранний переход второй вкладки объясняет прежние падения busy. Уточнённый E2E с удержанием всех запросов сначала упал с 2 вместо 1; временная диагностика удалена без сохранения cookie/приглашений.
- `serializeGuestBootstrap` использует Web Locks, затем транзакционную FIFO-очередь IndexedDB (`soon:guest-bootstrap` / `queue`). AutoIncrement-номер подтверждается commit до HTTP; значение содержит только expiresAt. Сохранены lease 45с, продление каждые 5с, ограничение ожидания и cleanup. Ошибка захвата не обходит очередь, ошибка cleanup не маскирует HTTP-результат; при полном запрете API остаётся single-tab очередь. RoomApiService, UI и зависимости не менялись.
- Unit модуля **6/6**, серия двух режимов **20/20 E2E**, расширенные целевые **9/9 PASS**. Финальный check unit **225/225**, затем integration **43/43** и полный isolated E2E **38/38** (1,8 мин) PASS только в `soon_test`, Mailpit локальный без relay. Проверены реальные транзакции, обе комнаты после reload, blocked/denied APIs, orphan/invalid tickets, HTTP failure/retry, lease renewal, enqueue abort и cleanup denial; page errors отсутствуют.
- F13 завершён, общий E2E зелёный. Документы актуализированы, по просьбе пользователя этап включён в коммит `Fix cross-tab guest bootstrap fallback with IndexedDB` 30 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. Следующие этапы — F10–F12/F05; ops/устройства/HTTPS не повторялись.

## F08: позиция и фокус после возврата — 30 октября

- DOM-восстановление перенесено из DictionaryNavigationStateService в локальный PagePositionRestoreService, предоставляемый Dictionary/History. Память journey/TTL/снимков/позиций сохранена. `prepareRestore` фиксирует navigation ID/фокус до render; callback `afterNextRender` и Scroll того же перехода независимо разрешают один финальный rAF. Ожидания восьми кадров и polling нет.
- Ввод/фокус пользователя отслеживаются с создания страницы, включая ожидание API. Новый/отменённый переход, destroy, потеря доступа/актуальности и detached host отменяют работу; старый callback не завершает новую заявку. Для конфигурации без Router Scroll — явный WAIT_FOR_ROUTER_SCROLL=false; без navigation достаточно render. При исчезновении карточки сохранён обычный focus заголовка.
- Browser baseline: поиск после TTL/replay терял фокус (ожидаемое падение), уход со страницы PASS. Unit сервиса **15/15**, финальный общий check unit **223/223**, целевые dictionary/history E2E **5/5 PASS**. Полный isolated E2E в `soon_test`: **30 PASS/1 FAIL**, прежний two-tab storage fallback bootstrap. Он воспроизводится и на отдельной исходной сборке `aa560a9` (3/3 FAIL), без F08; добавлен отдельный F13. F08 завершён, общий E2E не зелёный. Integration/ops/реальные устройства/HTTPS не повторялись; SQL/зависимости/Router config не менялись. Включено в коммит `Separate navigation memory from page position restoration` 30 октября.

## F07: контекст доступа и состояние сохранения — 30 октября

- `AccountReadAccess`, `readAccess()` и `hasReadAccess()` находятся рядом с identity/data signals в AccountService. Архив, личная запись, словарик, история и память навигации используют единый договор чтения. `captureMutation()` объединяет прежние generation/identityVersion guards; dataVersion и same-owner refresh не отменяют владельца мутации.
- `SaveAnswersComponent` **225→47 строк**; локальный `SaveAnswersStateService` (243 строки) владеет Reactive Forms consent, запросами, snapshot/claim, uncertain result и cooldown. В компоненте остались шаблон/действия/DOM-фокус. Один effect запускает чтение после изменения доступа; отдельная команда сверяет аккаунт. Убраны `ngOnInit`, initialized и load(refreshAccess), `busy` вычисляется по активной операции. Route params отслеживаются реактивно; snapshot скрывается сразу при недействительном read access/смене комнаты. Чтение и save/reconcile используют разные проверки актуальности.
- Baseline целевых E2E **8/8**, после изменения **10/10** PASS; финальный `npm run check` PASS, unit **208/208**, затем последовательно integration **43/43** и полный isolated E2E **29/29** (1,7 мин) PASS в `soon_test`. F08, SQL и зависимости не менялись; реальные устройства не проверялись. Аудит и архитектура актуализированы. Включено в коммит `Extract save answers state and centralize account access` 30 октября; препятствий нет.

## F06 и общий UUID — 30 октября

- `accountError(error, fallback)` принимает явный контекстный текст. DictionaryStateService больше не выбирает поведение сравнением русских сообщений; известные ошибки и серверные validation messages сохраняют приоритет. Новые четыре unit-теста, включая сначала падавшую проверку custom fallback, PASS.
- Проверки UUID в history routes и return routes используют shared `isUuid`; allowlist безопасных переходов сохранён. Сравнение со старым `safeReturnTo` на **6 662** примерах — без отличий; расширены существующие unit на разрешённые пути и отклонение query/fragment/лишнего сегмента/переноса строки.
- Полный `npm run check` PASS, unit **203/203**, затем integration **43/43** и full isolated E2E **23/23** PASS в `soon_test`. State/access/navigation не перестраивались; F07–F08 остаются следующим этапом с целевыми тестами. Реальные устройства не проверялись. Включено в коммит `Refine error handling, UUID validation and API contracts` 30 октября.

## F01–F03: актуальность мутаций и cooldown — 29 октября

- Поздние deleteAccount/save/deleteEntry проверяют generation/identityVersion перед изменением identity или инвалидацией архива; смена владельца через verify и refresh защищена. dataVersion намеренно не входит в mutation guard: собственное сохранение и same-owner freshness остаются рабочими.
- Старые finally submit/reconcile в SaveAnswers больше не снимают busy новой операции. Access refresh во время Retry-After завершает ложный loading и сохраняет видимый retry, который не активен до deadline. State service/формы/согласие/API не перестраивались.
- AccountService unit **17/17**, полный check unit **196/196**, integration **43/43**, full isolated E2E **23/23** и focused browser-регрессии **4/4** PASS. Новые browser-тесты используют настоящий Angular render/effect и управляемые HTTP/часы, проверяют отсутствие page errors. Независимое ревью без блокеров; реальные устройства не проверялись. Следующие улучшения — по `docs/CODEBASE_AUDIT_2026-10-29.md`. Включено в коммит `Fix async account races and migration cleanup` 30 октября.

## Разделение shared (пункт 4) — 28 октября

- `packages/shared/src/index.ts` стал публичной точкой реэкспортов на 11 строк. Вопросы/темы, ответы, комнаты, аккаунт, личный архив, словарик, история и общая валидация находятся в отдельных файлах; прежние 50 экспортов и импорты web сохранены. Компоненты, сервисы и поведение UI в этом этапе не менялись.
- Полный `npm run check` PASS (unit 172/172, production web/API build), integration **43/43**, полный isolated E2E **19/19** в `soon_test` с локальным Mailpit. Структура добавлена в `docs/ARCHITECTURE.md`; этап включён в коммит `Split shared contracts and validation by domain` 29 октября, препятствий нет.

## Единый стиль компонентов (пункт 5) — 28 октября

- Приведены к единому стилю `docs/CODE_QUALITY.md` 9 компонентов (`LoginComponent`, `AppComponent`, `HomeComponent`, `InvitationComponent`, `AccountComponent`, `PersonalAnswersComponent`, `SaveAnswersComponent`, `RoomComponent`, `TimeRangeInputComponent`): методы шаблона помечены `protected`, внутренние операции — `private`, выровнен порядок членов класса (зависимости → inputs/outputs → состояние и вычисления → lifecycle → действия шаблона → внутренние операции) и `DestroyRef`.
- В `LoginComponent` и `AppComponent` убраны `document.getElementById` и `setTimeout(..., 0)` для фокуса: используются scoped-запросы через `ElementRef` (`this.host.nativeElement.querySelector`) и `afterNextRender` с проверкой актуальности состояния и `DestroyRef`.
- Полный `npm run check` PASS, unit 172/172; целевой изолированный E2E в `soon_test` (`two-participants.spec.ts`, `privacy-and-bootstrap.spec.ts` — 6/6, `accounts.spec.ts` — 1/1) — **7/7 PASS**.

## История: состояние отделено от представления — 28 октября

- `HistoryComponent` 353→114 стр: оставлены шаблон, переходы Router (`openSource`, `NavigationStart`) и DOM focus/scroll через `afterNextRender`. Выделен компонентный `HistoryStateService` (312 стр) в `providers: [HistoryStateService]`, владеющий route params (`entryId`, `questionId`, `returnTo`), `page`, computed `records` (`historyScale`) и `ticks` (`historyTicks`), приватными writable signals (`_loading`, `_loadingMore`, `_error`, `_unavailable`, `_cursorUnavailable`) с публичными `.asReadonly()`, проверкой доступа/dataVersion/identityVersion, keyset-пагинацией, дедупликацией и `sameSituation`, командами `showMore()`, `retry()`, `remember()`, `rememberSource()` и типизированными `viewEvents$` без DOM.
- Полный `npm run check` PASS, unit 172/172; изолированный E2E в `soon_test` (`history.spec.ts` 2/2, `dictionary.spec.ts` 1/1, `accounts.spec.ts` 1/1) — **4/4 PASS**. Зафиксировано в коммите `Extract history page state into a scoped service`.

## Имена приватных signals — 27 октября

- Пары `_name`/`name` вместо `nameState`/`name` в AccountService, AppearanceService, BrowserStorageService, RoomSessionService, RoomDraftService и DictionaryStateService. Публичный API и поведение прежние. Правило — `docs/CODE_QUALITY.md`, `apps/web/AGENTS.md`. Полный check PASS, unit172/172. Зафиксировано в коммите `Rename private service signals to underscore-prefixed backing fields`.

## Словарик: состояние отделено от представления — 27 октября

- `DictionaryComponent`429→135стр: шаблон/действия с DOM, afterNextRender, фокус/scroll и переход в историю. Новый `DictionaryStateService`379стр предоставляется через component.providers; владеет фильтрами/debounce, запросами/страницами/retry, snapshots/access и navigation memory. Сигналы private/read-only, UI-события viewEvents$ не содержат DOM; отложенные действия проверяют request/query/access/destroy и сохраняют пользовательский фокус.
- Полный check PASS, unit172/172; полный isolated E2E19/19 PASS,1,8мин. По просьбе пользователя этап включён в коммит `Extract dictionary page state into a scoped service`.

## Read-only API состояния — завершено 27 октября

- Закрыты22 writable signals в AccountService, RoomSessionService, RoomDraftService, AppearanceService и BrowserStorageService: private state + public `.asReadonly()`. Встроенный ESLint `no-restricted-syntax` требует приватности прямых `signal()` во всех web `*.service.ts`. Полный `npm run check` PASS, unit172/172; полный isolated E2E19/19 PASS. Зафиксировано в коммите `Encapsulate service signals and enforce private state`.

## Правила Angular-кода — 27 октября

- Добавлены `apps/web/AGENTS.md` и `docs/CODE_QUALITY.md`; официальный `angular-developer` закреплён на `46e60f96903fa285de0c0298222931b7175a08ee` (`docs/ANGULAR_SKILL.md`). ESLint проверяет web Promise с учётом типов, вызовы signals, readonly inputs/outputs и границы static imports; `--max-warnings 0`. Восемь Angular diagnostics стали ошибками сборки. Зафиксировано в коммите `Add Angular development standards and quality checks`.

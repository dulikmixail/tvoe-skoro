# Повторный аудит кодовой базы — 29 октября 2026

Проверен checkout `0c6133c` (`Split shared contracts and validation by domain`). Это результат анализа и список предложений: рабочий код, конфигурация проверок и зависимости в этом этапе не менялись. Новые правила ниже пока не приняты и не включены.

## Статус первого этапа реализации — 29 октября

По следующей команде пользователя **F01–F04 исправлены**. Late mutations проверяют generation/identityVersion, включая инвалидацию архива; finally сохранения принадлежит текущей операции; cooldown оставляет видимый retry; мигратор сохраняет первичную ошибку и завершает cleanup. Архитектура, формы, зависимости и SQL-миграции не менялись.

Регрессии сначала воспроизведены на исходном поведении. После исправления: AccountService unit 17/17, migrate unit 10/10; полный check unit **196/196**, integration **43/43**, full isolated E2E **23/23**, focused SaveAnswers **4/4** PASS. DB-проверки последовательные и только `soon_test`. Независимые ревью без блокирующих замечаний; риск зависимости теста от времени получения 429 устранён остановкой часов до выдачи ответа.

Первый этап включён в коммит `Fix async account races and migration cleanup` 30 октября. Дефекты F01–F04 ниже описаны в исходном виде для объяснения причин и критериев приёмки.

## Статус второго этапа реализации — 30 октября

Реализованы **F06, общий UUID/удаление мёртвого кода и DTO/SQL-проекции из F09**. Словарик передаёт явный fallback в `accountError`. Единственный `isUuid` используется в shared, API и web; удалены три неиспользуемых backend-экспорта. Ответы комнат связаны с shared DTO, запросы состояния не читают JSON ответов, типы живых снимков и строк истории обходятся без прежних non-null assertions. JSON-контракты и опубликованные вопросы сохранены.

Проверено: полный `npm run check`, unit **203/203**, затем последовательно integration **43/43** и полный isolated E2E **23/23** (1,7 мин) в `soon_test` — PASS. Сравнение старого и нового `safeReturnTo` на **6 662** примерах — без отличий. Пробы через TypeScript compiler API: неверные status/action раньше компилировались, теперь отклоняются shared DTO (TS2322); исходники при пробах менялись только в памяти.

После второго этапа оставались **F05, F07–F08, F10–F12** и незакрытые части дополнительных пунктов 6–10. Следующее согласованное изменение — F07, его текущий статус ниже. Выделение ArchiveReadService, runtime aliases и изменение архитектуры во второй этап не входят. Этап включён в коммит `Refine error handling, UUID validation and API contracts` 30 октября.

## Статус F07 — 30 октября

Согласованное упрощение **F07 завершено**. Контекст `AccountReadAccess` и проверки `readAccess`/`hasReadAccess` находятся в AccountService; навигация, архив, личная запись, словарик и история используют один договор. `captureMutation()` сохраняет прежнюю проверку generation/identityVersion без dataVersion; same-owner refresh и собственное сохранение не меняют владельца мутации.

`SaveAnswersComponent` сократился **225→47 строк**. Компонент предоставляет локальный `SaveAnswersStateService` (243 строки), владеющий consent, запросами, claim/room, неоднозначным результатом и cooldown. `ngOnInit`, initialized и boolean-параметр load удалены: единственный effect запускает чтение после изменения подтверждённого доступа, вход/retry отдельно запрашивают его сверку. Snapshot виден только при актуальном read access и маршруте. Запрос чтения и активная save/reconcile операция разделены; собственное изменение dataVersion не отменяет save. Маршрут комнаты отслеживается реактивно.

Восемь целевых E2E прошли до изменения рабочего кода; после рефакторинга **10/10** — включая поздний ответ после same-owner refresh и смену комнаты при reuse компонента. Пять новых unit проверяют различие чтения/мутации, повторный вход с тем же ID, logout и destroy. Финальный `npm run check` PASS, unit **208/208**, затем последовательно integration **43/43** и полный isolated E2E **29/29** (1,7 мин) PASS в `soon_test`.

Следующий самостоятельный этап — **F08**. Остаются F05, F10–F12 и незакрытые дополнительные улучшения, включая необязательные helpers пагинации/фокуса. DOM-восстановление, SQL, зависимости и конфигурация линтера этим этапом не менялись. Этап включён в коммит `Extract save answers state and centralize account access` 30 октября.

## Статус F08 — 30 октября

**F08 завершён.** Восстановление вынесено в локальный `PagePositionRestoreService`, предоставляемый страницами словарика и истории. Память journey/TTL больше не зависит от DOM/rAF/Scroll. `prepareRestore` до render фиксирует navigation ID/фокус и возвращает callback для `afterNextRender`; готовность view и Scroll того же перехода учитываются независимо, после обоих условий выполняется один финальный frame. Лимит восьми кадров и polling удалены. Без Router Scroll используется явный режим `WAIT_FOR_ROUTER_SCROLL=false`; без navigation достаточно view.

Пользовательский ввод/фокус отслеживаются с создания страницы, поэтому завершение повторной загрузки после TTL не перехватывает уже выбранное поле. Новый/отменённый переход, устаревший request/access, detached host и destroy отменяют работу; старый callback не меняет новую операцию. При исчезновении цели сохраняется прежний переход к заголовку с обычным focus.

До изменения browser-сценарий фокуса после TTL/replay упал, уход со страницы прошёл. Отдельная method-level проба старого restore показала раннюю прокрутку после девяти кадров без Scroll; это не браузерное воспроизведение задержки Router. Новый сервис проверен через настоящий Angular DI и управляемые Router events/frames: **15/15 unit PASS**. Общий `npm run check` PASS, unit **223/223**; целевой dictionary/history E2E **5/5 PASS**. Полный isolated E2E только в `soon_test`: **30 PASS/1 FAIL**, существующий bootstrap storage fallback. Этот сценарий упал и на отдельной сборке исходного `aa560a9` без F08 (3/3 FAIL); подробности — F13, общий E2E не зелёный.

На этапе F08 следующим приоритетом стал **F13**, его итог указан ниже. Сервер/SQL/зависимости и конфигурация Router не менялись; integration/ops/реальные устройства/HTTPS этим этапом не повторялись. Временный baseline checkout удалён. Этап включён в коммит `Separate navigation memory from page position restoration` 30 октября.

## Статус F13 — 30 октября

**F13 завершён.** Подтверждённая гонка localStorage fallback устранена транзакционной FIFO-очередью IndexedDB. Web Locks сохранён основным механизмом, в очереди находятся только временные метаданные. Уточнённая регрессия до исправления упала с двумя одновременными запросами вместо одного; причина и поведение при отказах разобраны в F13 ниже. Сервер, SQL, HTTP-контракты и зависимости не менялись.

Проверено: unit модуля **6/6**, серия Web Locks/IndexedDB **20/20 E2E**, расширенные целевые **9/9 PASS**. Финальный `npm run check` PASS, unit **225/225**; последовательно integration **43/43** и полный isolated E2E **38/38** (1,8 мин) PASS в `soon_test`. Обе комнаты доступны после reload, очередь очищается; проверены отказ/отсутствие API, брошенные записи, retry, renewal, abort и отказ cleanup. Снимки/traces/video отключены, Mailpit локальный без relay. Ops/реальные устройства/HTTPS не повторялись; по просьбе пользователя этап включён в коммит `Fix cross-tab guest bootstrap fallback with IndexedDB` 30 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались.

Следующие самостоятельные этапы — **F10–F12** и небольшой **F05** с save-path integration; helpers пагинации/фокуса и ArchiveReadService остаются необязательными.

## Статус F10, часть 1 — 31 октября

**Часть 1 завершена:** настоящий RoomSessionService покрыт 26 детерминированными unit через публичные Angular application/DI API, реальный effect scheduler, управляемые API/browser/time. Baseline дал **24 PASS/2 FAIL**: online запускал запрос скрытой вкладки; storage hint терялся во время submit, после 429 сверка не запускалась. Второй дефект также воспроизведён в браузере с реальным сохранением, native storage event и управляемым Retry-After. Исправление — две проверки в сервисе; перестройка состояния, таймеров, lifecycle, форм и API не потребовалась.

После исправления unit **26/26**, focused recovery E2E **5/5 PASS**. Финальный `npm run check` PASS, unit **251/251**; полный isolated E2E **39/39** (1,8 мин) PASS только в `soon_test`, Mailpit локальный без relay. Снимки/traces/video отключены, API остановлены runner. Integration/ops/реальные устройства/HTTPS не повторялись; по просьбе пользователя этап включён в коммит `Test room session transitions and fix refresh triggers` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались.

После части 1 оставались детерминированные проверки DictionaryStateService/HistoryStateService с сохранением существующих E2E; итог части 2 указан ниже.

## Статус F10, часть 2 — 31 октября

**Согласованный F10 завершён.** Добавлены 14 unit настоящего DictionaryStateService и 22 unit HistoryStateService. Общий fixture использует настоящие AccountService/DictionaryNavigationStateService, публичные Angular application/DI/effect scheduler, управляемые HTTP/route/browser/time. Он проверяет реальные правила доступа и памяти, не копируя их в заглушки.

Все **36/36 PASS** на исходном рабочем коде: debounce/фильтры/маршруты, pagination/dedup/cursor retry, несовместимые версии/формулировки/шкалы, warm cache и TTL/replay, частичный retry, source return/restore guards, freshness/новый владелец/logout/destroy. Новых дефектов в проверенных сценариях не выявлено; рабочие сервисы, компоненты, API, SQL, форматы хранения и зависимости не менялись.

Финальный `npm run check` PASS, unit **287/287**; целевые isolated dictionary/history E2E **5/5 PASS** в `soon_test` с локальным Mailpit без relay, без снимков/traces/video. Полный E2E после 39/39 части 1 не повторялся: менялись только тесты и документы. Integration/ops/реальные устройства/HTTPS не повторялись. По просьбе пользователя этап включён в коммит `Test dictionary and history state transitions` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались; следующие этапы — F11, F12 и небольшой F05. Необязательные helpers отдельно.

## Статус F11 — 31 октября

**F11 завершён.** Direct integration entry points и TestApiProcess используют integrationDatabaseUrl поверх существующего isolatedDatabaseUrl до создания Pool/проверки порта/запуска API. Обязательны явные TEST_DATABASE_URL и DATABASE_URL, совпадающие после нормализации и указывающие на локальный soon_test. Частичные проверки удалены; Playwright сохраняет прежнюю строгую проверку БД в config.

Исправлен дополнительный случай прямого запуска: URL без порта теперь передаётся Pool и дочернему API уже с 55432, поэтому потребители не возвращаются к PostgreSQL default 5432. Оба dotenv override дочернего API отключены, включая приоритетный в установленной версии DOTENV_OVERRIDE.

Новые subprocess-пробы настоящих entry points с подменой Pool/socket/listener/spawn/fetch до импорта: baseline **0 PASS/6 FAIL**, итог **6/6 PASS** (36 отдельных запусков). Проверяются отказ до I/O для отсутствующих/небезопасных/разных настроек, безопасные loopback/CI/IPv6 и нормализация; исходные строки/credentials в отчёт не выводятся. Дополнительная проба dotenv aliases до исправления **2 PASS/1 FAIL**, после PASS. Вместе с тремя новыми unit окружения целевые **14/14 PASS**.

Финальный `npm run check` PASS, unit **296/296**; после последней правки TestApiProcess повторный integration **43/43 PASS**. Целевой isolated account E2E **1/1 PASS** только в soon_test с локальным Mailpit без relay, без снимков/traces/video. Полный E2E не повторялся: runner/config прежние, TestApiProcess используется только integration. Ops/реальные устройства/HTTPS не повторялись. Рабочие приложения/SQL/зависимости/архитектура сохранены; журналы и README обновлены. По просьбе пользователя этап включён в коммит `Enforce database isolation at test entry points` 31 октября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Далее F12 и небольшой F05; необязательные helpers отдельно.

## Статус F12 — 31 октября

**F12 завершён.** В API включены type-aware no-floating-promises/no-misused-promises, добавлена симметричная граница API → web. Shared защищён от обращений к собственному публичному index и выбранных DOM globals, включая globalThis. Backend прошёл новые Promise-правила без правок; зависимости и архитектура не менялись.

Новый lint-policies.test.ts проверяет настоящий ESLint.lintText с реальными TypeScript project paths: baseline **13 PASS/8 FAIL**, итог **21/21 PASS**. Разрешённый код проходит без diagnostics; нарушение даёт ожидаемый rule ID без parser errors. Существующие web/core/shared/private-signal guards, private/read-only API, void opt-out и локальные параметры сохранены. Примеры существуют только в памяти и не исполняются.

validateSubmission использует чистый range-предикат, отдельный учёт seen IDs и Map проверенных Answer без as number. Пять новых проверок точных ошибок/дубликатов/порядка/frozen input проходят до и после изменения; shared **81/81 PASS**. Сравнение старой и новой функций на **19 330** синтетических входах обеих тем — без отличий в ответах и error fields/сообщениях/порядке. Регламент уточняет проверки актуальности await/catch/finally, обработку rejection и ветвление по типам/кодам вместо текста ошибок.

Финальный `npm run check` PASS, unit **322/322**; затем последовательно integration **43/43** и полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test с локальным Mailpit без relay, без снимков/traces/video. Остановленный Docker Desktop и существующие db/mail запущены без пересоздания/удаления, временные API остановлены runners; временная копия shared и differential script удалены. Backend-исходники/SQL/Angular-компоненты и сервисы не менялись; ops/реальные устройства/HTTPS не повторялись. Аудит/регламент/README/локальные журналы актуализированы. По просьбе пользователя этап включён в коммит `Strengthen lint policies and simplify submission validation` 1 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Следующий основной этап — F05; необязательные helpers/ArchiveReadService отдельно.

## Статус F05 — 1 ноября

**F05 завершён; основные пункты F01–F13 закрыты.** AccountsService.save вычисляет max(submitted_at) PostgreSQL-агрегацией внутри INSERT personal_answers по текущему session_id. JavaScript Date/getTime и лишний параметр удалены; дополнительного round trip/миграции нет. Существующая транзакция, блокировки, consent/ownership/idempotency/tombstone проверки и публичный формат дат сохранены.

Новая [HTTP save-регрессия](../tests/integration/accounts.test.ts#L942) создаёт три раунда одной ms: позднее партнёр, позднее владелец, равные времена. Источники получают точные финальные ответы/timestamps первым UPDATE при включённом immutable trigger; снимки создаёт только API. Сравнение PostgreSQL text проверяет точное равенство completed_at и max исходных submitted_at без Date, а history — точный порядок при одинаковых публичных timestamp строках. Baseline на прежнем backend **43 PASS/1 FAIL**: .036000 вместо .036937; после исправления **44/44 PASS**.

Финальный `npm run check` PASS, unit **322/322**; затем последовательно integration **44/44** и полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test с локальным Mailpit без relay, без снимков/traces/video. Остановленный Docker Desktop и существующие db/mail запущены без пересоздания/удаления; временные API остановлены runners, порты 3001/3002 свободны. Ops/реальные устройства/HTTPS не повторялись. README и локальные журналы обновлены. По просьбе пользователя этап включён в коммит `Preserve microseconds in saved round completion times` 1 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Дальше — необязательная чистка таймера/типов/test helpers, подписи будущих тем и ArchiveReadService отдельной задачей.

## Завершающий проход, пункт 1 — 1 ноября

**Завершён.** В RoomsService четыре сигнатуры используют единый RoomIdentity; две проверки прежней формы GuestRow заменены деструктуризацией. Все три controller-вызова уже передавали контекст; поиск участия остаётся guest-first/account-second. TestApiProcess отменяет проигравший shutdown timeout через AbortController/finally после Promise.race, сохраняя 5-секундное ожидание до SIGKILL.

Новые [shutdown unit](../tests/unit/api-process.test.ts) используют публичные start/stop и естественный beforeExit отдельного Node-процесса с подменёнными API/network/fetch. Baseline старого helper **1 FAIL**: stop 0,07 мс, затем idle 5000,89 мс; после исправления вся graceful subprocess-проба ~83 мс вместо ~5092 мс, включая Node/tsx. Отдельный force-unit после обработки Promise при 4999 мс видит только SIGTERM, при 5000 мс — SIGKILL. Новые **2/2**, целевые с entry-point guards **8/8 PASS**.

По `.nvmrc` через имеющийся nvm установлен Node **24.22.2** вместо доступного в терминале 26; проверки выполнены на проектной версии. Финальный `npm run check` PASS, unit **324/324**; затем integration **44/44** и полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test с локальным Mailpit без relay, без снимков/traces/video. Временные API остановлены runners, порты 3001/3002 свободны. Пины/зависимости/SQL/HTTP-контракты не менялись; ops/реальные устройства/HTTPS не повторялись. README и локальные журналы актуализированы. По просьбе пользователя этап включён в коммит `Simplify room identity and cancel API shutdown timers` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Следующий отдельный этап — читаемость тестов/helpers; ArchiveReadService и подписи будущих тем необязательны.

## Читаемость тестов — 4 ноября

**Завершена.** Общий [deferred()](../tests/support/deferred.ts) заменяет четыре копии gate/deferred, 16 ручных void-resolvers и Promise-заготовку RoomSession. [Фабрика PersonalAnswers](../tests/support/personal-answers-fixture.ts) переиспользуется в account-page fixture и dictionary/history/appearance E2E. Значимые ID/даты, исторические формулировки и отсутствующие ответы остаются явными в сценариях; общий helper не зависит от Angular.

В пяти E2E-файлах добавлено 60 вызовов test.step для восьми длинных сценариев с учётом двух вариантов TTL/replay. Действия и утверждения остались в сценариях; нужные следующему этапу значения возвращаются через const. Управляемое время, удержание ответов и cleanup сохранены. AST-сверка с `79511e1` подтвердила прежний порядок expect/assert, действий браузера/сети и названия тестов с учётом release→resolve; 14 сравнений прежних/новых фабрик обеих тем и истории из 11 раундов совпали.

На Node **24.22.2** baseline затронутых unit **68/68 PASS**, после helpers также **68/68 PASS**. Финальный `npm run check` PASS, unit **324/324**; затем полный isolated E2E **39/39 PASS** (1,8 мин) только в soon_test с локальным Mailpit без relay и отключёнными снимками/traces/video. Docker Desktop и существующие db/mail запущены без пересоздания/удаления. Временный API остановлен runner, порты 3001/3002 свободны. Рабочий код/SQL/runner/зависимости не менялись; integration/ops/реальные устройства/HTTPS не повторялись. README и журналы актуализированы. По просьбе пользователя этап включён в коммит `Improve test readability with shared fixtures and E2E steps` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Основной аудит и читаемость тестов закрыты; ArchiveReadService и подписи будущих тем остаются необязательными отдельными задачами.

## ArchiveReadService — 4 ноября

**Завершён.** Чтение list/dictionary/detail/history вместе с SQL, курсорами, типами строк и маппингом перенесено в [ArchiveReadService](../apps/api/src/features/accounts/archive-read.service.ts#L89). Четыре GET используют его напрямую через DI AccountsModule после прежнего подтверждения сеанса и общего лимита. [AccountsService](../apps/api/src/features/accounts/accounts.service.ts#L26) сохраняет state/save/deleteEntry/deleteAccount, account→room locks и savedState; сервисы не зависят друг от друга. AccountsService 463→221 строк; новый сервис — 255 строк.

AST-сверка с `b22550d` подтвердила идентичность всех 12 методов, типов/констант/маппинга и тела controller-методов с учётом смены четырёх получателей. SQL истории остался одним statement; точность курсоров, собственные tombstones, фильтры владельца, consent и транзакционные проверки сохранены. Тестовые сценарии не переписывались.

Node **24.22.2**: baseline integration **44/44 PASS**; финальный `npm run check` PASS, unit **324/324**; затем integration **44/44** и полный isolated E2E **39/39 PASS** (1,8 мин), последовательно только в soon_test с локальным Mailpit без relay и отключёнными снимками/traces/video. Существующие db/mail не перезапускались/пересоздавались; временные API остановлены runners, порты 3001/3002 свободны. SQL/DTO/миграции/зависимости/Angular не менялись; ops/реальные устройства/HTTPS не повторялись. Архитектура, README и журналы актуализированы. Оба этапа включены по просьбе пользователя в коммит `Extract archive reads and simplify shared imports` 4 ноября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Из оставшихся предложений — короткие подписи при добавлении будущих тем.

## Что фактически проверено при аудите 29 октября

- Повторно прочитаны исходные пять пунктов и дополнительные пункты 6–10 из предыдущего аудита, текущие инструкции, требования, архитектура и журналы прогресса.
- Выполнены независимые проверки frontend, backend и shared/тестов. Выводы сопоставлены с вызывающим кодом и существующими проверками.
- Свежий `npm run check` PASS: ESLint без предупреждений, Prettier, строгая типизация тестов, сборки API/production Angular, unit **172/172**.
- AST-проверка текущего frontend/shared: все **43** поля сервисов с прямой инициализацией `signal()` приватны. Эта проверка не доказывает глубокую неизменяемость значений или безопасность любых aliases/factories.
- Compiler API: shared сохраняет **50** публичных экспортов, **11** модулей без циклов; общие helpers не добавлены в публичный index.
- Без БД выполнены диагностические пробы позднего удаления аккаунта, устаревшего `finally` сохранения, отказа cleanup миграций, лишнего таймера тестового runner и ограничений ESLint. Их границы указаны ниже.
- Интеграции, E2E, ops, реальные устройства и публичный HTTPS в этом аудите не запускались. Предыдущие integration 43/43 и E2E 19/19 относятся к этапу 28 октября; они не являются новым результатом этого аудита.

## Статус первоначальных пунктов

| № | Пункт | Итог повторной проверки |
|---|---|---|
| 1 | Закрыть writable signals сервисов | Выполнено: private state, публичные readonly signals и команды; прямые `signal()` дополнительно ограничены ESLint. Ошибки актуальности асинхронных операций рассматриваются отдельно в F01–F03. |
| 2 | Выделить состояние словарика | Выполнено: `DictionaryStateService` предоставляется страницей, компонент владеет DOM/навигацией. Локальные упрощения F06–F08 реализованы последующими этапами, результаты указаны выше. |
| 3 | Применить подход к истории | Выполнено: `HistoryStateService`, page providers, readonly состояние, события представления. Проверки владельца и точного контекста сохранены. |
| 4 | Разделить shared | Выполнено: публичный index на 11 строк, предметные файлы; дополнительные файлы/переименование `packages` не требуются. Общий `isUuid` добавлен вторым этапом 30 октября. |
| 5 | Единый стиль компонентов и render hooks | Выполнено в согласованном объёме: protected методы шаблона, private внутренние операции, scoped DOM и render hooks. Дополнительная унификация lifecycle — отдельный пункт 7. |
| 6 | Убрать `.set()` из шаблонов | Не выполнено, но первоначальное замечание было слишком категоричным. В account/personal-answers осталось четыре присваивания простого локального `confirmDelete`. Это допустимое управление состоянием компонента; именованные команды полезны при появлении дополнительных действий. Не нужно автоматически закрывать все component signals readonly-парами, как межсервисное состояние. |
| 7 | Унифицировать lifecycle через DestroyRef | Частично выполнено: Login, Account и SaveAnswers переведены. `RoomSessionService` сохраняет `OnDestroy` и `destroyed`; Appearance/BrowserStorage тоже используют `OnDestroy`. Сам hook корректен; полезно убрать дублирующий флаг при следующем изменении RoomSession после тестов polling. |
| 8 | Упростить AccountComponent, общий код пагинации/фокуса | Частично выполнено F07–F08: AccountComponent использует общие read guards; восстановление позиции Dictionary/History отделено от памяти переходов. Дедупликация и фокус после добавления страниц по-прежнему повторяются в account/dictionary/history; небольшие helpers остаются возможным упрощением. Универсальный базовый store не требуется. |
| 9 | Общий UUID, унификация импортов, границы API | Частично выполнено 30 октября: общий `isUuid` заменил повторы в shared/API/web, включая return routes. Простая замена backend imports на `@soon/shared` некорректна: API использует NodeNext и compiled Node, а TypeScript paths не переписывает runtime imports. Единый alias требует отдельного решения runtime resolution. Симметричного ESLint-запрета API → web пока нет. |
| 10 | Backend hygiene: мёртвый код и разделение чтения архива | Частично выполнено 30 октября: после повторной проверки потребителей удалены `validationError`, `CURRENT_QUESTION_SET`, `TIME_RU_V1`; реализованы DTO/SQL-проекции F09. Чтение архива всё ещё совмещено с записью в AccountsService; выделение read-сервиса остаётся отдельным возможным шагом. |

Основания: текущие `AccountService`, `DictionaryStateService`, `HistoryStateService`, их page providers, `packages/shared/src/index.ts`, `eslint.config.mjs`. Согласованные изменения подтверждаются коммитами `0d437bf`, `1d43e55`, `30ad08f`, `faa3094`, `0c6133c`.

## Дефекты и рискованные переходы состояния

### F01. Позднее удаление аккаунта сбрасывает новую личность — высокий приоритет

Источник: [account.service.ts](../apps/web/src/app/core/account/account.service.ts#L173), строки 173–188.

`deleteAccount()` после `await` безусловно вызывает `changed(null)`; при неоднозначной ошибке также безусловно сбрасывает identity. В соседних `verify`, `logout` и обработке protected 401 уже есть проверки поколения операции.

Воспроизведено на настоящем AccountService через Angular DI и HttpClient/Subject без HTTP-сервера: DELETE аккаунта A остаётся pending; успешный verify устанавливает аккаунт B; поздний успех DELETE A меняет account B на null при known=true. Это сброс клиентского состояния, не доказательство удаления B на сервере или утечки данных. Refresh сможет восстановить серверное состояние, но старый ответ не должен его затирать.

Минимальное исправление: захватить owner/generation операции и проверить актуальность перед изменением identity в success/catch.

Приёмка: поздний успех и поздняя ambiguous failure удаления A сохраняют подтверждённый B; обычное удаление A работает; существующие late verify/stale 401 тесты остаются зелёными.

### F02. Старый finally снимает busy у новой операции — высокий приоритет

Источник: [save-answers.component.ts](../apps/web/src/app/features/account/save-answers.component.ts#L155), строки 155–156 и 190–191.

`submit` и `reconcile` в finally проверяют только уничтожение компонента. При смене доступа effect меняет operation и сбрасывает busy; пользователь может начать следующую операцию. Завершение старой снимает busy у неё.

Исполнено на реальном методе prototype.submit с signals и управляемыми Promise: A pending → действия invalidation effect → B pending → A завершается → busy становится false. Это проверка метода; браузер и полный Angular effect/render цикл не запускались.

Минимальное исправление: guard актуального operation также в finally. Сохранить различие между read freshness и mutation ownership: собственный успешный save меняет dataVersion, поэтому добавлять полное сравнение всех версий механически нельзя.

Приёмка: старая операция не меняет busy/error/claim/навигацию новой; повторные клики не создают параллельных сохранений во время B.

### F03. Cooldown плюс access refresh может оставить loading — средний приоритет

Источник: [save-answers.component.ts](../apps/web/src/app/features/account/save-answers.component.ts#L55), строки 55–71, 85–86, 203–208.

Статически прослежена цепочка: 429 устанавливает coolingDown; возврат фокуса вызывает проверку аккаунта; effect ставит loading=true; после подтверждения доступа `load(false)` сразу выходит из-за cooldown. Таймер снимает только coolingDown, загрузку не возобновляет. Полный браузерный сценарий не воспроизводился.

Существующая ошибка и кнопка повторной проверки остаются ниже содержимого, поэтому ручное восстановление возможно. Это не полная блокировка страницы, но ожидание выглядит продолжающейся загрузкой без запроса.

Минимальное исправление: явный переход из ожидания Retry-After к загрузке либо завершение loading с доступным retry при пропуске запроса. Не запускать запрос раньше deadline.

Приёмка: 429 → focus recheck → окончание deadline оставляет согласованное состояние с рабочим повтором; ошибочный loading не остаётся навсегда.

### F04. Cleanup миграций маскирует первичную ошибку — средний приоритет

Источник: [migrate.ts](../apps/api/src/migrate.ts#L13), строки 13–14, 42, 47–49.

Ошибка ROLLBACK заменяет исходную ошибку миграции. Ошибка advisory unlock в finally пропускает release и pool.end. Получение клиента расположено до try.

Воспроизведено без БД через transpile/VM и fake Pool: основная операция бросает original, unlock бросает cleanup; наружу приходит cleanup, release/end не вызываются.

Минимальное исправление: гарантированный cleanup через вложенные finally, уничтожение неисправного клиента, сохранение первичной ошибки. Образец уже есть в `Database.transaction`; не нужен новый общий transaction framework.

Приёмка: ошибки connect/operation/rollback/unlock не пропускают применимый cleanup; первичная ошибка сохраняется. SQL-миграции не переписываются.

### F05. При сохранении теряются микросекунды completedAt — низкий приоритет

**Закрыт 1 ноября:** max(submitted_at) вычисляется внутри INSERT средствами PostgreSQL. Источник: [accounts.service.ts](../apps/api/src/features/accounts/accounts.service.ts#L441); новый save-path integration и итоговые проверки указаны в статусе F05 выше.

На момент аудита максимум submitted_at вычислялся через JavaScript Date/getTime и записывался обратно. Два раунда внутри одной миллисекунды теряли фактическую последовательность, затем сортировались по ID. Существующая keyset-пагинация корректно обрабатывала уже сохранённое значение; пропуски страниц этим не были доказаны.

Потеря точности следовала из кода и документированного поведения node-postgres; 1 ноября она воспроизведена на настоящем HTTP save. Прежние точные timestamp fixtures вставляли snapshots напрямую и не покрывали эту запись; новая регрессия проверяет сохранение из исходных participants и порядок history.

Приёмка подтверждена: настоящий save сохраняет значение, равное PostgreSQL max исходных submitted_at, включая разные микросекунды одной ms у обоих участников и равные timestamps.

## Где упростить код с практической пользой

### F06. Выбор поведения по русскому тексту ошибки

**Закрыто 30 октября:** `accountError(error, fallback)` принимает контекстное сообщение; словарик больше не сравнивает русские строки. Четыре unit-теста проверяют default/custom fallback, сохранение специальных ошибок и серверного сообщения. До изменения один из них падал из-за игнорирования custom fallback.

Источник: [dictionary-state.service.ts](../apps/web/src/app/features/account/dictionary/dictionary-state.service.ts#L311), строки 311–315.

До исправления сервис сравнивал результат accountError с полной русской строкой, чтобы выбрать fallback словарика. Изменение копирайта незаметно меняло ветку программы.

Минимально: передавать fallback/context в accountError либо выбирать ветку по типу/коду ошибки. Приёмка: смена формулировки общего сообщения не влияет на классификацию ошибок словарика. Новый framework ошибок не нужен.

### F07. Общий контекст доступа и более простая страница сохранения

**Выполнено в согласованном объёме 30 октября:** общие read/mutation guards и локальный SaveAnswersStateService; проверенные результаты указаны в статусе F07 выше. Небольшие helpers слияния страниц/фокуса остаются отдельными возможными упрощениями пункта 8, а DOM-восстановление — F08.

Источники после F07: [account.service.ts](../apps/web/src/app/core/account/account.service.ts#L39), [account.component.ts](../apps/web/src/app/features/account/account.component.ts#L146), [save-answers-state.service.ts](../apps/web/src/app/features/account/save-answers-state.service.ts#L60), [save-answers.component.ts](../apps/web/src/app/features/account/save-answers.component.ts#L23).

До изменения NavigationStateService одновременно владел доступом, памятью переходов, TTL и DOM-восстановлением. Страницы обращались к нему даже ради проверки владельца. AccountComponent самостоятельно повторял accountId/identityVersion/dataVersion guards; SaveAnswers имел другую модель.

Выделить маленькие операции capture/read-access/current-access рядом с AccountService. Локальный номер request/operation остаётся у владельца запроса. Контекст чтения и контекст мутации должны иметь разные явно описанные инварианты.

Основание для локального SaveAnswersStateService: запросы, consent, сохранение, проверка неоднозначного результата, cooldown. В компоненте остаются шаблон/DOM/действия. До изменения initialized + ngOnInit + effect + load(refreshAccess) создавали неявную цепочку «refresh завершился → другой effect продолжит загрузку».

Для Account/Dictionary/History достаточно небольших функций слияния страницы по ключу и проверки, можно ли переместить фокус. Проверка исторического контекста, 404 курсора и правила доступа остаются предметными. Размер класса сам по себе не основание для выделения.

Приёмка: гарантированное скрытие данных при неизвестном доступе, отбрасывание позднего ответа после смены владельца/маршрута, собственные мутации не отменяют сами себя, компоненты не получают универсальный базовый store.

### F08. Память навигации отделить от DOM-восстановления

**Завершено 30 октября:** локальный PagePositionRestoreService, координация render/Scroll без кадрового лимита и отмена при пользовательском действии; результаты проверок и ограничение общего E2E указаны в статусе F08 выше.

Источники после изменения: [page-position-restore.service.ts](../apps/web/src/app/core/routing/page-position-restore.service.ts#L77), [dictionary.component.ts](../apps/web/src/app/features/account/dictionary/dictionary.component.ts#L107), [history.component.ts](../apps/web/src/app/features/account/history/history.component.ts#L112).

До изменения ожидание router Scroll ограничивалось восемью requestAnimationFrame, после чего восстановление выполнялось независимо от события. В первоначальном аудите сбой не воспроизводился; при реализации подтверждены перехват фокуса после TTL в браузере и ранний restore без Scroll в method-level пробе.

Предпочтительный договор: дождаться Scroll соответствующей navigation и готового view; отдельно определить fallback для отсутствия события. Сохранить отмену по поколению, host.isConnected и запрет перебивать пользовательский фокус. Простое удаление проверок недопустимо.

Для статичных заголовков/полей можно постепенно использовать template refs + viewChild, который обновляется вместе с view. Scoped querySelector для динамических списков допустим. Массовая замена всех querySelector не является отдельной целью.

Приёмка: возврат после нескольких страниц/истечения кеша, поздний Scroll, быстрый уход со страницы, фокус уже перемещён пользователем. Сначала добавить focused tests, затем менять планирование.

### F09. Сделать DTO и SQL-результаты явными

**DTO/SQL-проекции выполнены 30 октября:** `invitation`, `status`, `submit`, `results` и внутренний `state` имеют shared return types; `join` — явный внутренний тип результата. Readonly-массив вопросов копируется в DTO без type assertions. `state`/проверка предыдущего сохранения выбирают только нужные поля; словарик/detail — явные поля снимка. `PersonalSnapshotRow` отражает живую запись, отфильтрованную по `deleted_at IS NULL` и защищённую CHECK миграции002; `PersonalStateRow` не требует JSON. `HistoryRow` различает наличие и отсутствие результата LEFT JOIN, поэтому прежние `!` удалены. SQL истории, фильтры, блокировки и формат ответов сохранены.

Источник: [rooms.service.ts](../apps/api/src/features/rooms/rooms.service.ts#L88), [accounts.service.ts](../apps/api/src/features/accounts/accounts.service.ts#L74), [archive-read.service.ts](../apps/api/src/features/accounts/archive-read.service.ts#L31).

До исправления RoomsService возвращал inferred объекты вместо shared Invitation/SessionState/SessionResults; строковые статусы расширялись до string. Frontend считал HTTP-ответ соответствующим shared, но compiler не связывал его с результатом backend. Различие readonly Question[]/Question[] требовало явного решения без as SessionState.

До исправления AccountsService.state читал SELECT * из personal_answers/sessions/participants, хотя ему нужны только идентификаторы/привязки/статусы/expiry. Лишние JSON-массивы ответов загружались в память, но утечка в ответ API не обнаружена. Точные проекции и row-типы устраняют это чтение и необходимость questions!/answers!.

Дополнительно выполнено 4 ноября: ArchiveReadService для list/dictionary/detail/history с маппингом результатов выделен отдельным согласованным этапом. History остаётся одним SQL statement, блокировки и транзакции сохранены у AccountsService; результаты проверок указаны в статусе ArchiveReadService выше.

Приёмка: опечатка в status/пропуск обязательного DTO поля останавливает build; запрос state не читает массивы ответов; существующие owner/consent/tombstone/cursor проверки сохраняются.

### F10. Покрывать переходы состояния, а не только число тестов

Источники: [room-draft.test.ts](../tests/unit/room-draft.test.ts#L15), [ACCEPTANCE.md](ACCEPTANCE.md#L65), unit-файлы и E2E словарика/истории.

На момент аудита не было unit-тестов реальных DictionaryStateService, HistoryStateService и RoomSessionService. RoomDraft unit подставляет RoomSession. F10 31 октября добавил [26 проверок настоящего RoomSessionService](../tests/unit/room-session.test.ts), [14 проверок DictionaryStateService](../tests/unit/dictionary-state.test.ts) и [22 проверки HistoryStateService](../tests/unit/history-state.test.ts). Публичные Angular application/DI API и реальный effect scheduler сохранены; подменяются HTTP/route/browser/time. Для словарика/истории общий fixture использует настоящие сервисы аккаунта и памяти навигации; существенные browser-гонки продолжают проверяться E2E.

При baseline 24/26 прошли, две регрессии упали: online запускал запрос скрытой вкладки; storage hint во время submit не откладывался, и после 429 сверка не начиналась. Последний случай подтверждён [browser-регрессией](../tests/e2e/recovery.spec.ts) с настоящим сохранением, native storage event и виртуальным Retry-After (0 GET вместо 1). Исправление — проверка видимости в onOnline и учёт busy вместе с refreshing при отложенной сверке; таймеры, OnDestroy, формы, контракты и зависимости не перестраивались.

Согласованные детерминированные проверки с управляемым временем/ответами выполнены:

1. F01–F03: поздние mutation success/error/finally, смена аккаунта, 429+focus — проверены предыдущими этапами; дублировать эти сценарии ради количества не требуется.
2. RoomSession: 26 unit охватывают один активный запрос, 5→10→30 секунд, Retry-After seconds/date, hidden/visible/online, destroy, поздние state/results/submit и смену identity, expiry/недоступность, reconciliation и отложенные межвкладочные события. Итоговые проверки части 1 указаны в статусе реализации выше.
3. Dictionary/History: перезапуск фильтров/маршрута, replay нужного числа страниц после TTL, retry текущего cursor, отсутствие восстановления старого snapshot после смены владельца — 36 unit PASS; подробности и итоговые проверки в статусе части 2 выше.

Сохранять node:test и Playwright. Цель — проверка нужного результата и ошибок; не вводить процент coverage или тест на каждую строку как замену смысловой приёмке.

### F11. Одинаковая защита БД при любом входе в тесты

Источники: [api-process.ts](../tests/support/api-process.ts#L12), [api.test.ts](../tests/integration/api.test.ts#L26), [accounts.test.ts](../tests/integration/accounts.test.ts#L30), [test-environment.mjs](../scripts/lib/test-environment.mjs).

На момент аудита стандартный npm runner уже применял строгий isolatedDatabaseUrl. Прямые тестовые entry points повторяли более слабые проверки имени/части URL и допускали, в частности, чужой порт 5432 с именем soon_test. Это не было дефектом обычного `npm run test:integration`.

**Закрыт 31 октября:** существующий валидатор переиспользуется до создания тестового Pool и запуска API, частичные дубли убраны. Приёмка подтверждена: неправильные host/port/URL overrides БД отклоняются до сетевого подключения, разрешены только допустимые локальные soon_test; ошибки валидации не раскрывают credentials. Нормализованный URL передаётся потребителям, dotenv не может перезаписать его у дочернего API. Результаты проверок приведены в статусе F11 выше.

### F12. Закрепить несколько проверяемых практик

**Закрыт 31 октября.** Итоги проверок приведены в статусе F12 выше.

- Type-aware no-floating-promises/no-misused-promises включены для API и сохраняются в web. Реальный backend прошёл новые правила без правок: новая необработанная ошибка API этим не установлена.
- Добавлена симметричная граница API → web, запрет обращения к своему публичному index внутри shared и выбранные shared DOM globals, включая globalThis. Это статические import/reexport patterns; dynamic imports и новые aliases остаются на ревью.
- Настоящую конфигурацию ESLint проверяют [21 unit](../tests/unit/lint-policies.test.ts) на разрешённых/запрещённых примерах Promise, import boundaries, private writable signals и shared DOM; baseline **13 PASS/8 FAIL**, итог **21/21 PASS**. Массовый autofix и новый общий ruleset не вводились.
- [Регламент](CODE_QUALITY.md) явно требует контекст актуальности await, включая catch/finally, и ветвление по типизированным данным/кодам вместо отображаемого текста. Проверка семантики гонок остаётся на ревью и в поведенческих тестах; void не заменяет обработку rejection.
- isUuid уже был чистым. validateSubmission использует чистый range-предикат и отдельный seen для диагностики присутствия/дубликатов; Map<string, Answer> содержит проверенные числовые поля без as number. Сохранены прежние paths/сообщения/порядок ошибок и canonical ответы: shared **81/81 PASS** и **19 330** differential-сравнений без отличий. Исходная функция была runtime-безопасна; это упрощение контракта внутри валидатора.

Критерий принятия правила: есть конкретная ошибка/повторение, известна область применения, проверены разрешённый пример и нарушение, определены обоснованные исключения.

### F13. Нестабильный bootstrap двух вкладок без Web Locks — отдельный разбор

Обнаружено при итоговом прогоне F08 30 октября. Источники: [guest-bootstrap-lock.ts](../apps/web/src/app/core/browser-storage/guest-bootstrap-lock.ts#L35), [privacy-and-bootstrap.spec.ts](../tests/e2e/privacy-and-bootstrap.spec.ts#L193), [guest-bootstrap-lock.test.ts](../tests/unit/guest-bootstrap-lock.test.ts#L33).

На этапе F08 в полном прогоне зарегистрированы два `/api/guest` вместо одного при удержанном первом ответе. Одиночный повтор прошёл; серия 10 дала 1 PASS/9 FAIL, преимущественно на ожидании состояния «Создаём приглашение…» в обеих вкладках. Без изменений F08, в отдельном checkout/сборке `aa560a9`, тот же сценарий упал 3/3 раза. Bootstrap и тест тогда не менялись; причина ещё не была установлена.

Диагностика F13 30 октября подтвердила гонку: при одновременном старте каждая вкладка видела только собственный ticket=1 в localStorage, обе начинали HTTP. Пока первый ответ удерживался, вторая получала 204 и создавала комнату — отсюда исчезновение busy. Это ошибка fallback, а не самостоятельный дефект UI. Потеря доступа на прежнем коде отдельно не воспроизводилась. Временная диагностика хранила только метаданные очереди и HTTP-порядок, затем удалена.

Реализована FIFO-очередь IndexedDB: атомарные readwrite-транзакции, autoIncrement-номер, только expiresAt в значении, commit перед HTTP. Номер удаляется после ответа, lease 45 секунд продлевается каждые 5 секунд; брошенные/невалидные записи пропускаются. Web Locks остаётся основным механизмом. Без обоих доступных API сохраняется очередь одной вкладки. Ошибка захвата не запускает HTTP без блокировки; отказ cleanup не повторяет уже завершённый запрос. Обоснование механизма и ограничения — в [архитектуре](ARCHITECTURE.md).

E2E удерживает все запросы-конкуренты до контрольной проверки; прежняя реализация упала с 2 вместо 1. Приёмка: обе вкладки ожидают при одном запросе, затем обе комнаты доступны после reload, очередь очищается и содержит только временные метаданные. Реальные транзакции проверяются в браузере; unit на одной MemoryStorage больше не используется как свидетельство работы двух вкладок. Итоговые результаты этапа указаны в статусе F13 выше.

## Небольшой завершающий проход

- Выполнено 30 октября: три неиспользуемых backend-экспорта из пункта 10 удалены после повторной проверки потребителей.
- Выполнено 1 ноября: GuestRow | RoomIdentity заменён единым RoomIdentity в четырёх сигнатурах RoomsService, две проверки формы аргумента убраны. Все три controller-вызова уже передают его; guest-first/account-second порядок определения участия сохранён. Итоговые проверки указаны в статусе завершающего прохода выше.
- Выполнено 4 ноября: typed deferred и фабрика snapshots вынесены в tests/support, длинные E2E разделены test.step с сохранением действий/утверждений и cleanup. Общие функции готовят данные и ожидания, пользовательский сценарий остаётся видимым. Итоги проверок указаны в статусе читаемости тестов выше.
- Выполнено 1 ноября: в TestApiProcess проигравший delay(5000) отменяется AbortController в finally после Promise.race. Новая публичная start/stop/beforeExit регрессия на старом helper: stop 0,07 мс, затем idle 5000,89 мс; после исправления вся subprocess-проба ~83 мс. Отдельный unit подтверждает SIGKILL только при 5000 мс, после SIGTERM. Shutdown **2/2**, целевые unit **8/8**, полный check **324/324 unit**, integration **44/44** и полный isolated E2E **39/39 PASS** на Node 24.22.2. Это устранение задержки тестов, поведение приложения не менялось.
- phrase(questionId) в shared/time/time-format.ts — отдельная вручную поддерживаемая таблица десяти фраз. Для будущих тем осмысленно хранить короткую подпись в вопросе либо извлекать её из самого вопроса. Тексты некоторых коротких подписей намеренно сокращены, поэтому замена на dictionaryPhrase без проверки контента изменит UI. Сейчас дефект двух опубликованных тем не установлен.
- Исторические PROGRESS/ACCEPTANCE/ROADMAP содержат результаты разных этапов; актуальную короткую точку нужно отличать от истории. Старый пункт «следующий пункт 4» ниже завершённого этапа не означает незавершённость текущего shared.

## Что сохранять при упрощении

Не считать костылями автоматически: account→room locks; повторную проверку владельца/срока в транзакции; tombstones; guest bootstrap lock/fallback; clipboard fallback; FormControl→signal revision-мост; checks на поздние ответы; раздельные гостевые черновики и личный архив; точное сравнение исторической ситуации. Их необходимость связана с требованиями или уже проверенными browser-сценариями.

Не вводить без отдельной задачи: новый store, ORM, Signal Forms migration, другой test runner, FSD-перестройку, npm workspaces, массовое переименование файлов или стандарт «в каждом файле не больше N строк».

## Рекомендуемые этапы

1. **Корректность — завершено:** F01–F04 и регрессионные тесты.
2. **Понятные границы — завершено:** F06, UUID/мёртвый код, DTO и SQL-проекции из F09. Итоги проверок указаны в статусе второго этапа.
3. **Состояние и навигация — завершено:** согласованные F07–F08; результаты и ограничение общего E2E указаны в статусе F08. Локальные helpers account/dictionary/history остаются возможным дополнением; общий базовый store не требуется.
4. **Межвкладочный bootstrap — завершено:** F13, подтверждённая гонка fallback исправлена; полный E2E зелёный.
5. **Предотвращение регрессий — завершено:** F10 (RoomSession/Dictionary/History), F11 (изоляция тестовой БД), F12 (проверяемые правила качества). F05 также завершён 1 ноября: точность времени сохраняется в SQL и проверяется настоящим save-path integration. Завершающий пункт 1 (таймер/RoomIdentity), читаемость тестов/helpers и выделение ArchiveReadService выполнены. Основных открытых пунктов аудита нет; короткие подписи будущих тем остаются отдельным необязательным улучшением.

Для каждой правки рабочего кода: npm run check. Изменения хранения/API — integration в soon_test; затронутые пользовательские сценарии — соответствующие isolated E2E последовательно. Для audit-документа достаточно проверки ссылок и diff. Сам аудит не менял рабочий код; статус последующих исправлений указан в начале документа.

## Первичные источники для предлагаемых практик

- [Angular style guide](https://angular.dev/style-guide): группировка по функции и одной понятной ответственности; последовательность существующих соглашений. Это рекомендации Angular, а точные границы сервисов выше — проектное решение.
- [Angular queries](https://angular.dev/guide/components/queries): signal view queries отражают актуальное представление, в том числе условные элементы.
- [node-postgres: data types](https://node-postgres.com/features/types): Date не сохраняет микросекунды PostgreSQL.
- [typescript-eslint: no-unnecessary-type-assertion](https://typescript-eslint.io/rules/no-unnecessary-type-assertion/): правило умеет находить лишние assertions с type information. Оно не исправляет небезопасную модель данных и не заменяет явные DTO/guards.
- Локальные уточнения и уже действующие правила: [CODE_QUALITY.md](CODE_QUALITY.md), [ANGULAR_SKILL.md](ANGULAR_SKILL.md), [angular-developer/SKILL.md](../.agents/skills/angular-developer/SKILL.md).

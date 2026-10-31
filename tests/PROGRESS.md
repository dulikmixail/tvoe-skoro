# Проверки: точка продолжения

## F10, часть 2: настоящий dictionary/history state — 31 октября

- Новые `dictionary-state.test.ts` **14/14** и `history-state.test.ts` **22/22 PASS** на неизменённых рабочих сервисах. Общий `tests/support/account-page-fixture.ts` использует настоящие AccountService/DictionaryNavigationStateService, публичные Angular application/DI/effect scheduler, управляемые HTTP Subjects и route paramMap, browser events/rAF и node:test MockTimers Date/setTimeout/setInterval. Child scopes и application/platform уничтожаются, globals/таймеры восстанавливаются; приватные методы/состояние не вызываются и не подменяются.
- Проверяются моментальная redaction, отсутствие private requests до access check, retry, точные 300мс debounce и отмена таймера, theme/search/reset, поздние ответы, валидные исторические/invalid routes, pagination/dedup/focus events, cursor 404/reset, несовместимые истории version/wording/scale, warm cache, реальный TTL 5мин с сохранением метаданных, replay через новые cursors и retry только оставшихся страниц, source return, freshness того же владельца, смена владельца/401, logout и destroy. Нужные side effects подтверждаются HTTP-порядком и публичными signals/viewEvents/navigation API; новых дефектов в этих сценариях не найдено.
- Финальный `npm run check` PASS: lint 0 warnings, Prettier, strict TS, API/production web build, unit **287/287**. Целевые isolated dictionary/history E2E **5/5 PASS**, включая реальный render/effects, TTL/replay, focus, cursor/access и поздние ответы. Только `soon_test`, Mailpit локальный без relay; снимки/traces/video отключены, API остановлен runner.
- Полный E2E не повторялся после 39/39 части 1: менялись только тесты/документы, рабочие приложения и E2E-сценарии прежние. Integration/ops/реальные устройства/HTTPS не повторялись. Часть 2 завершена, согласованный F10 закрыт; по просьбе пользователя этап включён в коммит `Test dictionary and history state transitions` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались. Далее F11/F12/F05.

## F10, часть 1: настоящий RoomSessionService — 31 октября

- Новый `tests/unit/room-session.test.ts`: реальный сервис, публичные Angular application/DI/effect scheduler и destruction; управляемые API Promise, browser EventTarget/rAF и node:test MockTimers для Date/setTimeout. Fixture изолирует глобальные объекты и закрывает Angular application/platform. На исходном сервисе **24/26 PASS**: падали сохранение storage hint во время pending submit и отсутствие запроса при online в hidden tab. После двух минимальных guards **26/26 PASS**; прямых вызовов приватных методов/состояния нет.
- Проверяются отсутствие overlap, точные границы 5/10/30с и Retry-After seconds/date, visible/hidden/reconnect, results error/retry/stop, unavailable/expiry, cleanup после destroy, поздние state/results/submit, identity/redaction, ambiguous submit/reconciliation и coalescing межвкладочных hints. Тесты проверяют публичные сигналы, observable, API-порядок и storage side effects.
- Новая browser-регрессия в `recovery.spec.ts` дважды упала на исходной сборке в ожидаемой точке (GET после cooldown: 0 вместо 1). В `soon_test` ответы реально сохраняются, sibling загружает серверный статус и посылает native storage event, затем закрывается; первая вкладка получает управляемый 429. Часы устанавливаются до приложения, пауза — до 429; до срока GET отсутствует, после срока ровно один GET, readonly экран и notice, повторного submit/page errors нет. Focused recovery **5/5 PASS** после исправления.
- Финальный `npm run check` PASS: lint 0 warnings, Prettier, strict TS, API/production web build, unit **251/251**. Полный isolated E2E **39/39** (1,8 мин) PASS. DB-прогоны последовательные только в `soon_test`, Mailpit локальный без relay; снимки/traces/video отключены, API остановлены runner. Integration/ops/реальные устройства/HTTPS не повторялись; API/SQL/формат хранения не менялись. Часть 1 завершена, по просьбе пользователя этап включён в коммит `Test room session transitions and fix refresh triggers` 31 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались; DictionaryStateService/HistoryStateService — следующая часть F10.

## F13: атомарный fallback гостевого bootstrap — 30 октября

- На свежей исходной сборке первый baseline 4/4 PASS, повторная серия воспроизвела гонку. Временная безопасная диагностика подтвердила два независимых ticket=1 и два HTTP; исчезновение busy было следствием раннего создания комнаты второй вкладкой. Удержание всех запросов в gate вместо только первого сделало регрессию однозначной: до правки bootstrap FAIL (2 вместо 1), после PASS. Диагностика удалена; cookie/приглашения не записывались.
- Unit `guest-bootstrap-lock.test.ts` **6/6**: Web Lock до завершения ответа, восстановление локальной очереди после ошибки, граница retry до/после начала операции, синхронный/асинхронный отказ открытия IndexedDB, запрет обхода очереди при неожиданной ошибке, blocked upgrade и закрытие позднего соединения. Проверка настоящих межвкладочных транзакций перенесена в браузер, без имитации их гарантий одной MemoryStorage.
- Серия Web Locks/IndexedDB **20/20 E2E PASS**. Расширенные целевые **9/9 PASS**: четыре режима двух вкладок (обычные/отсутствующие/запрещённые Web Locks и blocked localStorage), обе комнаты после reload, только expiry metadata и пустая очередь после успеха; брошенные/невалидные записи + HTTP retry, продление lease, single-tab при полном запрете storage, abort enqueue без HTTP, cleanup denial после принятой cookie без повтора. Во всех новых browser-сценариях проверяются page errors.
- Финальный `npm run check` PASS: lint 0 warnings, Prettier, strict TS, API/production web build, unit **225/225**. Затем последовательно integration **43/43** и полный isolated E2E **38/38** (1,8 мин) PASS. F13 завершён; прежнее ограничение полного прогона F08 устранено. Только `soon_test`, Mailpit локальный без relay, снимки/traces/video отключены; API остановлены runners, порты 3001/3002 свободны. Ops/реальные устройства/HTTPS не повторялись; по просьбе пользователя этап включён в коммит `Fix cross-tab guest bootstrap fallback with IndexedDB` 30 октября. При фиксации проверены состав изменений и diff; тесты повторно не запускались.

## F08: восстановление view/Scroll и пользовательский фокус — 30 октября

- Два browser-сценария добавлены до изменения рабочего кода: после TTL/replay фокус поиска перехватывался старой карточкой (ожидаемый FAIL), уход со страницы PASS. Новый тест сохраняет выбранные пользователем focus/scroll при повторной загрузке двух страниц. Отдельная временная method-level проба старого метода подтвердила прокрутку на девятом кадре без Scroll; задержка Router в браузере этой пробой не моделировалась.
- Новый `page-position-restore.test.ts` использует настоящий сервис/Angular DI и управляемые Router events/frames: **15/15 PASS**. Проверяются оба порядка render/Scroll, задержка больше 8 кадров без polling, чужой/старый Scroll, замена/отмена заявки и navigation, stale access/request, detached host, focus/input до готовности данных, destroy/cleanup и явный режим без Router Scroll. Старый callback не отменяет новую заявку; исчезнувшая цель переводит focus к заголовку.
- Финальный `npm run check` PASS: lint 0 warnings, Prettier, strict TS тестов, API/production web build, unit **223/223**. Целевые dictionary/history E2E **5/5 PASS**; полный isolated E2E: **30 PASS/1 FAIL**, two-tab bootstrap storage fallback (2 запроса вместо 1 при удержанном первом ответе). Отдельный повтор PASS, серия 10: 1 PASS/9 FAIL (часть — ожидаемое busy-состояние не наблюдается). Та же неизменённая проверка в отдельном checkout/сборке исходного `aa560a9` без F08: **3/3 FAIL**, поэтому общий прогон не объявляется зелёным; отдельный F13 требует диагностики.
- Все browser/DB-прогоны последовательные и только в `soon_test`. В baseline checkout не копировался `.env`, runner получил изолированное окружение через существующий validator; checkout удалён, shared node_modules сохранён. Снимки/traces/video отключены, Mailpit локальный без relay; API остановлены runners. Integration/ops/реальные устройства/HTTPS не повторялись; сервер/SQL не менялись. Включено в коммит `Separate navigation memory from page position restoration` 30 октября; при фиксации проверен diff, тесты повторно не запускались.

## F07: read/mutation guards и SaveAnswersStateService — 30 октября

- Четыре новых browser-сценария сохранения сначала проверены на исходной сборке вместе с прежними гонками — **8/8 PASS**: отсутствие private requests до подтверждения доступа, повтор после ошибки проверки, неоднозначный save с результатом saved/available и уход при pending read. После реализации добавлены same-owner refresh и переход между комнатами при reuse компонента; целевой файл **10/10 PASS**. Проверяются настоящий render/effects, HTTP-порядок/число запросов, consent/busy и отсутствие page errors, без обращения к приватному состоянию.
- Пять новых unit реального AccountService через Angular DI/HttpClient Subjects проверяют немедленную инвалидизацию read access, сохранение ownership при refresh/собственном save, повторный login с прежним ID, logout и destroy. AccountService **22/22 PASS**.
- Финальный `npm run check` PASS: lint 0 warnings, форматирование, строгий TS тестов, сборки API/production web, unit **208/208**. Последовательно integration **43/43** и полный isolated E2E **29/29** (1,7 мин) PASS только в `soon_test`; существующие archive/dictionary/history/owner/cursor сценарии сохранены. Снимки/traces/video отключены, Mailpit локальный без relay, временные API остановлены runners; основная БД и чужой порт не использовались. Ops/реальные устройства/HTTPS не проверялись; F08 не менялся. Включено в коммит `Extract save answers state and centralize account access` 30 октября; при фиксации проверен diff, тесты повторно не запускались.

## Второй этап: F06, UUID/мёртвый код, F09 — 30 октября

- Новый `account-errors.test.ts`: default/custom fallback, неизвестная/сетевая ошибка и сохранение специальных ошибок/серверного validation message — **4/4**. До изменения custom fallback давал **1 ожидаемое падение**. Общий `isUuid` проверен на допустимый прежний формат, отсутствие coercion и отклонение мусора; существующие return-route тесты расширены. Целевой набор unit **108/108** PASS.
- Отдельная временная проба сравнила старый и новый `safeReturnTo` на **6 662** примерах — без отличий. Compiler API-пробы с подменой исходника только в памяти: неправильные status комнаты/action приглашения в прежнем inferred-коде компилировались, с shared return types дают TS2322. Эти пробы не добавляли тестовых API или искажённых исходников в репозиторий.
- Полный `npm run check` PASS: lint 0 warnings, форматирование, строгая типизация тестов, сборки API/production web, unit **203/203**. Затем последовательно integration **43/43** и full isolated E2E **23/23** (1,7 мин) PASS только в `soon_test`; проверены существующие сценарии owner/consent/tombstone/cursor, темы, словарик/история и сохранение.
- Снимки/traces/video отключены; Mailpit локальный без relay; временные API остановлены runners. SQL-миграции не менялись; тестовые запросы и очистка выполнялись только в `soon_test`. Основная БД и чужой порт не использовались. Ops/реальные устройства/HTTPS не проверялись. Остаток и приёмка — отчёт аудита. Включено в коммит `Refine error handling, UUID validation and API contracts` 30 октября; при фиксации проверен diff, тесты повторно не запускались.

## Первый этап F01–F04 — 29 октября

- Регрессии сначала проверены на исходном поведении: поздние success/error удаления и устаревшая инвалидация архива падали; у мигратора 6 новых failure cases падали; четыре браузерных сценария SaveAnswers падали по ожидаемым UI-assertions. После правок AccountService **17/17**, migrate **10/10** PASS.
- Полный `npm run check` PASS: lint 0 warnings, форматирование, строгие типы тестов, сборки API/production web, unit **196/196**. Integration **43/43**, затем full isolated E2E **23/23** (1,7 мин) PASS только в `soon_test`. После фикса замечания ревью о времени получения 429 focused E2E **4/4** PASS: stale save error/success, stale reconcile error, 429→focus→deadline→retry. Проверяются настоящий render/effect, checkbox/busy/сообщения, отсутствие page errors; private state не подменяется.
- Снимки/traces/video отключены, Mailpit только локальный без relay, API остановлены runners. Новые unit не подключаются к БД; SQL-миграции не менялись. Реальные устройства/HTTPS/ops не повторялись. Отчёт помечен актуальными статусами; F05–F12 и прежние дополнительные улучшения остаются. Включено в коммит `Fix async account races and migration cleanup` 30 октября; при фиксации проверен diff, runtime-тесты не повторялись.

## Повторный аудит качества — 29 октября

- Свежий `npm run check` PASS: lint 0 warnings, форматирование, строгие типы тестов, сборки API/production web, unit 172/172. Рабочий код и тесты не менялись; integration/E2E/ops/БД не запускались.
- Отдельные пробы без БД подтвердили late delete identity, stale save finally, cleanup миграций, лишний 5-секундный таймер runner и ограничения текущего линтера. Method-level SaveAnswers-проба не является браузерным воспроизведением; 429+focus и timestamp precision отмечены в отчёте как статические выводы.
- Остаток и приёмка — `docs/CODEBASE_AUDIT_2026-10-29.md` (F01–F12). В первую очередь нужны регрессионные тесты мутаций и unit на polling/backoff/visibility; существующие E2E словарика/истории сохраняются. Новые тесты и исправления этим аудитом не реализованы.

## Разделение shared (пункт 4) — 28 октября

- Сверка до/после через TypeScript compiler API подтвердила прежние 50 публичных экспортов и их категории type/value. AST-сверка подтвердила неизменность содержимого всех 52 перенесённых объявлений; опубликованная тема прогулки не менялась. Во всех 11 модулях shared нет циклов зависимостей или внутренних импортов через index; общие helpers не попали в публичные экспорты.
- Полный `npm run check` PASS: lint 0 warnings, format, strict TS, сборки API/production web, unit **172/172**. Существующие тесты и их импорты сохранены.
- Integration **43/43**, затем полный isolated E2E **19/19** (1,7 мин) PASS только в `soon_test`. Проектные PostgreSQL/Mailpit подняты через Docker Desktop; SMTP только локальный, relay выключен. QA-снимки, traces и видео отключены; временные API остановлены runners. Реальные устройства и публичный HTTPS в этом этапе не проверялись. Этап включён в коммит `Split shared contracts and validation by domain` 29 октября; при фиксации повторно сверены 52 объявления с исходным index и проверен diff, runtime-тесты не повторялись.

## Единый стиль компонентов (пункт 5) — 28 октября

- Полный `npm run check` PASS: lint 0 warnings, format, strict TS, сборки API/production web, unit 172/172. В `apps/web/src/app` не осталось вызовов `document.getElementById` и `setTimeout` для управления DOM-фокусом.
- Целевой изолированный E2E в `soon_test`: `two-participants.spec.ts` и `privacy-and-bootstrap.spec.ts` (6/6), `accounts.spec.ts` с локальным Mailpit (1/1) — **7/7 PASS**. Проверены фокус заголовков и полей входа (`#login-email`, `#email-code`), переключение email/кода, сохранение/удаление записей и аккаунта, пропуск к содержимому (`#main-content`), создание и прохождение раунда комнаты. Временный API 3002 остановлен runner, проектные DB/Mailpit оставлены healthy. `git diff --check` PASS.

## HistoryStateService — 28 октября

- Полный `npm run check` PASS: lint 0 warnings, format, strict TS, сборки API/production web, unit 172/172. Новый сервис автоматически проверен правилом ESLint private signal.
- Целевой изолированный E2E в `soon_test`: `history.spec.ts` (2/2), `dictionary.spec.ts` (1/1) и `accounts.spec.ts` (1/1 с локальным Mailpit) — **4/4 PASS**. Зафиксировано в коммите `Extract history page state into a scoped service`.

## Переименование приватных signals — 27 октября

- После замены `nameState` на `_name` полный `npm run check` PASS: lint0warnings, format, strict TS, сборки API/production web, unit172/172. Тесты не обращаются к приватным полям и не менялись.

## DictionaryStateService — 27 октября

- Полный `npm run check` PASS: lint0warnings, format, strict TS, сборки API/production web, unit172/172. **Полный isolated E2E19/19 PASS**,1,8мин, с безопасным capture flags словарика/истории. По просьбе пользователя включено в коммит `Extract dictionary page state into a scoped service`.

## Read-only signals сервисов — 27 октября

- Полный `npm run check` PASS: lint0warnings, format, strict TS, сборки API/production web, unit172/172. `no-restricted-syntax` проверяет приватность прямого `signal()` во всех web `*.service.ts`. Полный isolated E2E **19/19 PASS**,1,7мин. Включено в коммит `Encapsulate service signals and enforce private state`.

## Автоматические правила качества — 27 октября

- Финальный единый `npm run check` PASS: lint с0warnings, format, strict TS тестов, сборки API/production web и unit172/172. Новые правила ESLint проверены через LintText (18/18), 8 Angular extended diagnostics блокируют сборку. Включено в коммит `Add Angular development standards and quality checks`.

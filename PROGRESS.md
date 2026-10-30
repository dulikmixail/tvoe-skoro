# Краткая точка продолжения

Обновлено 30 октября 2026. Перед продолжением читать этот файл, затем релевантные `apps/api/PROGRESS.md`, `apps/web/PROGRESS.md`, `tests/PROGRESS.md`. Исходный MVP — `REQUIREMENTS.md`, актуальный план — `docs/ROADMAP.md`. Не начинать заново.

## F07 — завершён 30 октября

- Согласованный объём: общие проверки read access рядом с AccountService, отдельный guard владельца мутации и локальный SaveAnswersStateService. В компоненте остаются шаблон/DOM-фокус/действия; существующие Reactive Forms и контракты сохраняются. F08/SQL/lint не входят в этап.
- Рабочее дерево перед началом чистое, HEAD `e4938af`. Восемь целевых E2E PASS на исходной реализации. Добавлены пять unit на read/mutation guards; свежий финальный `npm run check` PASS, unit **208/208**. `AccountReadAccess`/`readAccess`/`hasReadAccess` и `captureMutation` теперь принадлежат AccountService; навигация и страницы пользуются ими. SaveAnswersComponent 225→47 строк, локальный StateService (243 строки) владеет consent/запросами/claim/cooldown; данные скрываются computed-проверкой доступа, номер запроса и активная операция разделены. `ngOnInit`, initialized и `load(refreshAccess)` убраны.
- Целевые E2E на новом коде **10/10 PASS**, включая поздний ответ после same-owner refresh и переиспользование маршрута комнаты. Последовательно integration **43/43** и полный isolated E2E **29/29** (1,7 мин) PASS только в `soon_test`. Проверены прежние archive/dictionary/history/consent/owner/cursor сценарии; снимки/traces/video отключены, Mailpit локальный без relay, временные API остановлены runners. Основная БД и чужой порт не использовались.
- Аудит, архитектура, правила read/mutation guards и локальные журналы актуализированы. Остаток: F08, F05, F10–F12 и отдельные необязательные helpers/дополнения аудита. DOM-восстановление и зависимости не менялись. По просьбе пользователя этап включён в коммит `Extract save answers state and centralize account access` 30 октября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Препятствий нет.

## Второй этап аудита — завершён 30 октября

- Выполнены F06, общий UUID/мёртвый код и DTO/SQL-проекции F09. Убран выбор ошибки словарика по русскому тексту; `accountError` принимает явный fallback. Общий `isUuid` используется в shared, API и проверках return routes; три неиспользуемых backend-экспорта удалены.
- Ответы RoomsService явно связаны с shared DTO. Формат JSON сохранён, readonly-реестр вопросов копируется в массив DTO без assertions. SQL состояния сохранения выбирает только нужные поля; живые snapshots и строки LEFT JOIN типизированы без прежних `!`.
- Полный `npm run check` PASS, unit **203/203**; последовательно integration **43/43** и полный isolated E2E **23/23** (1,7 мин) PASS в `soon_test`. Совместимость `safeReturnTo` подтверждена на 6 662 примерах; TypeScript-пробы неверных status/action теперь отклоняются shared DTO (до аннотаций компилировались). Проверки ошибок включают сначала падавшую регрессию custom fallback. Временные API остановлены runners; Docker Desktop и проектные PostgreSQL/Mailpit оставлены работать.
- Остаток: F05, F07–F08, F10–F12 и незакрытые дополнения отчёта. Следующий этап — состояние/навигация с целевыми тестами; ArchiveReadService, aliases и общая перестройка архитектуры отдельно. Итоги и структура актуализированы в отчёте, `docs/ARCHITECTURE.md` и локальных журналах прогресса. По просьбе пользователя этап включён в коммит `Refine error handling, UUID validation and API contracts` 30 октября; при фиксации проверены состав изменений и diff, тесты повторно не запускались. Препятствий нет.

## Первый этап исправлений аудита — завершён 29 октября

- Исправлены F01–F04 из `docs/CODEBASE_AUDIT_2026-10-29.md`: поздние мутации не сбрасывают новую identity и не инвалидируют архив другого владельца; старые finally сохранения не снимают busy новой операции; cooldown оставляет видимый retry после access refresh. AccountService 17/17 unit PASS.
- Cleanup мигратора исправлен без изменения сигнатуры и SQL; новые тесты отказов 10/10 PASS (на исходном коде 6 падали). Новые четыре browser-регрессии сначала упали на исходной сборке по ожидаемым причинам; проверяют настоящий render/effect с управляемыми HTTP и временем.
- Полный `npm run check` PASS, unit **196/196**; последовательно integration **43/43** и полный isolated E2E **23/23** (1,7 мин) PASS только в `soon_test`. После устранения зависимости часов нового теста от скорости машины focused E2E **4/4** PASS. Независимые ревью F01/F04 и F02/F03 — без блокеров. Docker Desktop и проектные PostgreSQL/Mailpit healthy; временные API остановлены runners, основная БД и чужой порт не использовались тестами.
- Остаток — F05 и последующие улучшения из отчёта; следующий этап — сообщения ошибок, UUID/неиспользуемые экспорты и явные DTO/SQL-проекции. Новая архитектура состояния/навигации не вводилась. Этап завершён, препятствий нет. По просьбе пользователя включён в коммит `Fix async account races and migration cleanup` 30 октября; при фиксации проверены состав изменений и diff, runtime-проверки выше выполнены 29 октября.

## Повторный аудит качества — 29 октября

- Полный разбор и предлагаемые этапы — `docs/CODEBASE_AUDIT_2026-10-29.md`. Пункты 1–5 исходного аудита подтверждены кодом; дополнительные 6–10 проверены отдельно: lifecycle частично унифицирован, UUID/неиспользуемые экспорты/повторы пагинации ещё остаются. Простой `.set()` локального флага в шаблоне и `OnDestroy` сами по себе не ошибки.
- Диагностически воспроизведены поздний сброс новой identity после удаления старого аккаунта, устаревший `finally` сохранения и потеря первичной ошибки/cleanup при сбое миграций. Статически прослежены 429+focus/loading и потеря микросекунд при сохранении completedAt. Ни один из этих дефектов аудитом не исправлялся. Первыми предложены F01–F04 с регрессионными тестами; затем границы DTO/SQL, state/access/navigation и проверки.
- Свежий `npm run check` PASS, unit 172/172; проверены private прямые signals (43), shared exports (50) и отсутствие циклов shared. Integration/E2E/ops/устройства/HTTPS не повторялись, БД не использовалась. Изменены только отчёт и журналы прогресса; рабочий код/конфигурация прежние. Новые правила — предложения, реализация по следующей команде.

## Разделение shared — пункт 4 завершён 28 октября

- `packages/shared/src/index.ts` сокращён с 482 до 11 строк реэкспортов. Объявления перенесены в `questions.ts`, `themes.ts`, `answers.ts`, `rooms.ts`, `accounts.ts`, `personal-answers.ts`, `dictionary.ts`, `history.ts`, `validation.ts`. Валидация предметных запросов находится рядом с их контрактами; общие проверки формы запроса и курсора — в `validation.ts`.
- TypeScript подтвердил прежние 50 публичных экспортов и неизменность всех 52 перенесённых объявлений; внутренних циклов и импортов через index нет. Helpers не добавлены в публичный index. Импорты приложений и тестов сохранены; `themes/walk.ts` теперь импортирует тип Question напрямую.
- Полный `npm run check` PASS: lint 0 warnings, format, strict TS, сборки API/production web, unit 172/172. Последовательно выполнены integration **43/43** и полный isolated E2E **19/19** (1,7 мин) только в `soon_test`, с локальным Mailpit без relay. Docker Desktop и проектные PostgreSQL/Mailpit подняты; временные API остановлены runners. Основная `soon` и порт 5432 не использовались тестами.
- Карта предметных файлов добавлена в `docs/ARCHITECTURE.md`. Пункт 4 закрыт, обязательного остатка и препятствий нет. По просьбе пользователя этап включён в коммит `Split shared contracts and validation by domain` 29 октября. При фиксации повторно сверены все 52 объявления с исходным index и проверен diff; runtime-проверки выше выполнены 28 октября.

## Единый стиль компонентов — пункт 5 завершён 28 октября

- Приведены к единому стилю из `docs/CODE_QUALITY.md` 9 компонентов (`LoginComponent`, `AppComponent`, `HomeComponent`, `InvitationComponent`, `AccountComponent`, `PersonalAnswersComponent`, `SaveAnswersComponent`, `RoomComponent`, `TimeRangeInputComponent`): методы шаблона помечены `protected`, внутренние операции (`load` в `AccountComponent`, `request`/`focusField`/`focusAfterRender`/`tick`/`waitUntil` в `LoginComponent` и др.) — `private`, выровнен порядок членов класса (зависимости → inputs/outputs → состояние и вычисления → lifecycle → действия шаблона → внутренние операции) и `DestroyRef`.
- В `LoginComponent` и `AppComponent` убраны `document.getElementById` и `setTimeout(..., 0)` для фокуса: используются scoped-запросы через `ElementRef` (`this.host.nativeElement.querySelector`) и `afterNextRender` с проверкой актуальности шага и `DestroyRef`.
- Полный `npm run check` PASS: lint 0 warnings, format, strict TS, сборки API/production web, unit 172/172. Изолированный E2E в `soon_test` для затронутых сценариев (`two-participants.spec.ts`, `privacy-and-bootstrap.spec.ts` — 6/6, `accounts.spec.ts` с локальным Mailpit — 1/1) — **7/7 PASS**; временный API 3002 остановлен runner, проектные DB/Mailpit оставлены работать. Следующий оставшийся пункт аудита — пункт 4 (разделение `packages/shared/src/index.ts`).

## Упрощение истории — пункт 3 завершён 28 октября

- Выделен `HistoryStateService`, предоставляемый на уровне страницы (`HistoryComponent` 353→114 стр, `HistoryStateService` 312 стр). Сервис владеет route params (`entryId`, `questionId`, `returnTo`), `page`, computed `records` (`historyScale`) и `ticks` (`historyTicks`), приватными writable signals (`_loading`, `_loadingMore`, `_error`, `_unavailable`, `_cursorUnavailable`) с публичными `.asReadonly()`, проверкой доступа/dataVersion/identityVersion, keyset-пагинацией, дедупликацией и `sameSituation`, командами `showMore()`, `retry()`, `remember()`, `rememberSource()` и типизированными UI-событиями `viewEvents$` без зависимостей от DOM. В `HistoryComponent` остались только представление, переходы Router (`openSource`, `NavigationStart`) и управление фокусом/прокруткой через `afterNextRender`.
- Полный `npm run check` PASS, unit 172/172; изолированный E2E в `soon_test` (`history.spec.ts` 2/2, `dictionary.spec.ts` 1/1, `accounts.spec.ts` 1/1) — **4/4 PASS**. По просьбе пользователя зафиксировано в коммите `Extract history page state into a scoped service`.

## Имена приватных signals — 27 октября

- По решению пользователя суффикс `xxxState` заменён на `_xxx` для приватного writable signal с публичной read-only парой: `private readonly _loading = signal(false); readonly loading = this._loading.asReadonly();`. Затронуты Account, Appearance, BrowserStorage, RoomSession, RoomDraft и DictionaryState; публичные имена, логика и тесты не менялись. Соглашение закреплено в `docs/CODE_QUALITY.md` и `apps/web/AGENTS.md`; совпадает с примером официального `angular-developer` (`signals-overview.md`). Приватные signals без публичной пары и прочие поля сохраняют описательные имена без `_`.
- Полный `npm run check` PASS: lint0warnings, format, strict TS, сборки API/production web, unit172/172. Остатков `*State = signal` в web нет. Зафиксировано в коммите `Rename private service signals to underscore-prefixed backing fields`.

## Упрощение словарика — пункт 2 завершён 27 октября

- Выделен `DictionaryStateService`, предоставляемый на уровне страницы: фильтры/debounce, snapshots/access, запросы/пагинация/retry и память навигации. Компонент429→135стр, сервис379стр; DOM/focus/scroll/render hooks и переходы Router остались в компоненте. Между ними4 типизированных UI-события с guards, сервис не зависит от DOM. Сигналы приватны/read-only; новых библиотек, общего store или изменений API нет.
- Полный `npm run check` PASS, unit172/172; полный isolated E2E19/19 PASS,1,8мин. По просьбе пользователя включено в коммит `Extract dictionary page state into a scoped service`.

## Read-only состояние сервисов — завершено 27 октября

- Закрыты22 writable signals в5 сервисах (Account4, RoomSession12, RoomDraft4, Appearance1, BrowserStorage1): private state + public `.asReadonly()` с прежними именами чтения. Чужая запись `room.error.set` заменена `dismissError()`, unit редактора использует публичные действия. Приватность прямых `signal()` проверяет встроенный ESLint `no-restricted-syntax` во всех web `*.service.ts`. Полный `npm run check` PASS, unit172/172; полный isolated E2E **19/19 PASS**. Зафиксировано в коммите `Encapsulate service signals and enforce private state`.

## Правила Angular-разработки: этапы 1–3 завершены 27 октября

- Добавлены `docs/CODE_QUALITY.md`, `apps/web/AGENTS.md`, официальный `angular-developer` в `.agents/skills` (`docs/ANGULAR_SKILL.md`), type-aware правила ESLint и Angular extended diagnostics. Зафиксировано в коммите `Add Angular development standards and quality checks`.

# Проверки: точка продолжения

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

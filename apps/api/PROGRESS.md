# Backend: состояние для продолжения

Обновлено 2026-09-19.

## Сделано

- NestJS API с экспортом `createApp({ config?: Partial<Config> })` в `src/app.ts`; обычный запуск через `src/main.ts`.
- PostgreSQL через `pg`, миграция `migrations/001_initial.sql`, runner `src/migrate.ts` с advisory lock и checksum уже применённых миграций.
- Cookie guest auth (SHA-256 в БД; 32 random bytes; secure production __Host cookie; HTTP development cookie только при NODE_ENV=development), bootstrap, продление при create/join.
- Все 8 endpoints, авторизация, лимит двух участников, точные коды ошибок и безопасные ответы без чужих ответов до обоих submit.
- Join и submit сериализуются PostgreSQL `FOR UPDATE` по комнате. Canonical submit использует shared validation; сравнение повторов сравнивает значения, не порядок JSONB keys. БД дополнительно запрещает замену финальных ответов.
- Общие QUESTIONS / validateSubmission / compareRanges импортируются из packages/shared. Backend адаптер pinned `time-ru-v1`.
- Origin validation (также uppercase API path), HTTP security headers, no-store, JSON cap16KB, configurable rate limits/Retry-After, только явно доверенные прокси, hourly + startup cleanup.
- Статика Angular из `dist/web/browser`, SPA fallback; API неизвестных путей не возвращает HTML.

## Проверено

- `npm run build:api` проходит: NodeNext/CJS output поддерживает Nest12 ESM через Node24 require.
- `npm run db:migrate` успешно применён к локальному PostgreSQL проекта на :55432.
- `GET /api/health` ->200 `{status:"ok"}`.
- Изолированный production smoke: cookie Secure/HttpOnly/SameSite Lax/Path=/без Domain, отсутствие/ошибочный Origin403, uppercase /API bypass закрыт, headers, oversized JSON413, malformed JSON400 — всё прошло.
- Доменные integration + unit + E2E ведёт отдельный test агент; см. корневой PROGRESS.

## Локальные особенности

- Сервер был запущен compiled `node dist/apps/api/src/main.js` на :3000, tool session61479 (до маленького патча uppercase routing; следует перезапустить перед итоговой проверкой).
- Запросы к localhost/БД в этой среде требуют sandbox escalation; это не проблема кода.
- `node --watch` в sandbox получил EMFILE; root согласует dev-script.
- Для expiry integration использовать CLEANUP_ENABLED=false или config override; cleanup вручную: `app.get(CleanupService).run()`.

## Конфиг

NODE_ENV=development для HTTP, DATABASE_URL, APP_ORIGIN (origin без trailing slash), PORT=3000, ROOM_TTL_HOURS=72, GUEST_TTL_DAYS=7, CLEANUP_ENABLED=true, CLEANUP_INTERVAL_MS=3600000 (не больше часа), TRUST_PROXY explicit comma-separated CIDRs, STATIC_DIR=dist/web/browser; RATE_CREATE_GUEST_HOUR=10, RATE_CREATE_IP_HOUR=60, RATE_JOIN_IP_MINUTE=30, RATE_STATUS_GUEST_MINUTE=60, RATE_GUEST_IP_MINUTE=60.

## Ограничения

- Лимиты in-memory, рассчитаны на один backend-процесс; сбрасываются после рестарта.
- Публичный HTTPS и reverse proxy настраиваются deployment окружением. Внешние backups требуют отдельной политики хранения.

## Итог 21 сентября 2026

- Unit37/37 и integration13/13 ранее прошли на soon_test, включая два настоящих рестарта и сохранность результата.
- Production npm build и Docker build проходят; контейнер с этим API прошёл5/5 E2E на soon_test.
- Текущий обычный сервер запускается root на3000 из compiled main; старые session-ID выше больше не актуальны. Dev-script использует tsx watch, а не node --watch.
- Публичный HTTPS, реальный reverse proxy и политика backup остаются этапом размещения; см. docs/ACCEPTANCE.md.

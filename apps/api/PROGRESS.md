# Backend: состояние для продолжения

## Аккаунты, 2 октября 2026 — локальная реализация проверена

- Добавлена отдельная миграция `002_accounts.sql`: аккаунты, сеансы, email challenges, явная привязка участия и независимые снимки личных ответов. `001_initial.sql` не изменена. Root применил additive002 к основной soon; тестовая миграция/проверки остаются только в soon_test.
- SMTP через Nodemailer: нет логов кодов/токенов, нет debug/file/URL access, ограниченные timeout; при отсутствии/ошибке SMTP503 без ложного успеха. SMTP_* и AUTH_CODE_SECRET; productionTLS/постоянный секрет32+обязательны при включённой почте. Development без секрета использует случайный процессный fallback: перезапуск инвалидирует неиспользованные коды/receipt; root сохраняет постоянный секрет локально.
- 6цифр/10мин/5попыток;60с/5писем в час на email сохраняются в БД, отдельно IP limits. Challenge привязан к случайной HttpOnly proof cookie; HMAC кода, SHA-256 сеансов. Вход новый/существующий одинаков; account cookie защищённая production,30дней без продления. Receipt2мин из того же браузера восстанавливает потерянный verify-response тем же сеансом; новый код/выход/ротация/удаление блокируют старый receipt.
- Вход не сохраняет комнаты. POST personal-answers требует consent:true, account и исходную guest cookie, оба submit, живую комнату; locks account→room, только свои5и снимок вопросов. Повтор возвращает прежний id; конфликты не меняют участия и не раскрывают другой email. GET сохранения сверяет архив даже после истечения/очистки комнаты.
- Личный список/деталь/удаление; удалённая запись очищает questions/answers и сохраняет короткий tombstone до expiry комнаты. Удаление аккаунта каскадно отзывает все сеансы/архив, удаляет старые email challenges; guest cookie/неизменные ответы/72ч комнаты сохраняются. Account read живой ранее привязанной комнаты работает с другого устройства; другие комнаты не импортируются.
- Advisory locks browser→email упорядочивают отправку/verify/logout; account delete берёт email lock перед account. Logout удаляет также сеансы из proof receipts при потерянном verify-cookie, исключая возрождение через сетевой повтор.
- Фактически: API build прошёл; итоговые unit46/46, integration32/32 (13guest+19auth/archive) и E2E6/6 подтверждены в корневом PROGRESS.md и tests/PROGRESS.md. Интеграции/E2E только в soon_test, включая SMTP-disabled/IP limits, гонки logout/verify, ownership, очистку и удаление; runner и QA API остановлены. Внешние письма/реальные телефоны/HTTPS не проверены.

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

## Локальная сеть, 2 октября 2026
- 403 по192.168.2.80:4200 вызван точным сравнением Origin с APP_ORIGIN=localhost:4200. Локальная .env теперь задаёт http://192.168.2.80:4200; сервер и приглашения используют этот единственный адрес после перезапуска пользовательского dev-процесса. Код защиты и proxy changeOrigin=false сохранены.
- Security unit6/6 и integration13/13 с сетевым TEST_ORIGIN прошли только в soon_test. Пользовательские процессы3000/4200 не перезапускались; API3001 завершён тестовым runner. Основная soon не использовалась для проверок/очистки.

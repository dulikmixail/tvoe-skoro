# Проверки: точка продолжения

Обновлено 2 октября 2026. Сначала читать корневой PROGRESS.md. Интеграции и очистка — только `soon_test`; основная `soon` на55432 и чужой5432 не затрагиваются.

## Лента своего ответа: первый отдельный этап
- Production web build, ESLint/Prettier и строгая типизация тестов прошли. Сборщик macOS в sandbox завершился134; сборка вне sandbox прошла. API/схема БД не менялись.
- `test:e2e:isolated` с two-participants/recovery: **5/5**,9,6с. Новые assertions внутри существующих сценариев: пустой/частичный/обратный/отрицательный/дробный/выше max/неверный шаг ответ не рисуется, исправленный диапазон виден; точные0/max имеют ненулевую видимую точку внутри шкалы. next/back/reload, edit из review, offline/reopen и серверный submit из соседней вкладки не оставляют старый предпросмотр; review/ожидание/результат его скрывают. Новых полных round-тестов не добавлено.
- Отдельный ignored visual QA: **1/1**,1,3с, восемь состояний (320/360/800/1280, точные0/180 на320, длинная и неполная подписи), reduced-motion, overflow0/JSerrors0. Шесть снимков фактически просмотрены. Снимки только question-sheet/preview, без приглашений и кодов; `.local/answer-preview-qa` исключена из Git.
- Обе браузерные проверки выполнялись последовательно через managed runner, только soon_test с собственным API/SPA3002 и локальным Mailpit без relay. Runner завершил свои процессы. Основнаяsoon/чужой5432/пользовательский dev не затронуты; реальных писем не было.
- На этом этапе не повторялись unit/integration/почтовый E2E/ops: предыдущие54/32/6 ниже относятся к рефакторингу. Реальные телефоны, публичныйHTTPS и пилот по-прежнему не проверены; пилот отложен пользователем.

## После рефакторинга и обновления Angular
- Angular22.2.1; `npm ci` и итоговый `npm audit` прошли, известных уязвимостей0. ESLint и Prettier проходят, включая Angular-шаблоны; строгий TypeScript всех unit/integration/E2E проходит через `tests/tsconfig.json`.
- Production API+web build прошёл: initial306,97kB /82,15kB оценка передачи. Проверки до рефакторинга не подменяют этот прогон.
- **Unit54/54**: прежние46, три NestDI/readiness/shutdown, пять guards тестового окружения. Старые any устранены с сохранением проверок и typed HTTP/SQL fixtures.
- **Integration32/32**,14,1с после общей защиты окружения: guest13 + account19, толькоsoon_test. Настоящий локальный SMTP sink в памяти, коды не выводятся. Два настоящих рестарта API, гонки/блокировки, Origin/лимиты/expiry, неизменяемыйsubmit, явное согласие/свои5, аккаунтные сеансы/удаление и восстановление потерянных подтверждений прошли.
- **E2E6/6**,1,3мин через новый `test:e2e:isolated`: локальный Mailpit + собственный собранный API/SPA3002, толькоsoon_test. Полный гостевой раунд, регистрация/неверныйкод/пустоесогласие/архив, второй профиль, выход/удаление, другие гостевые черновики, offline/reopen, lostsubmit, соседняя вкладка, blockedstorage. Между письмами выдержана настоящая60с пауза. Chromium — эмуляция, не реальные устройства.
- Guards запрещают внешнюю/основнуюБД, чужой5432 и connectionoverrides; childSMTP/PG/DOTENV очищаются, реальнаяпочта не наследуется. Runner проверяет localMailpit/relay=false/banner, свободныйпорт и готовность собственногоchild; finally/signal останавливают только свои процессы. После прогона3001/3002 фактически свободны.
- Ops: backup/restore в собственных isolated PG17soon_test без сети/портов, совпадение8таблиц/миграций/constraints/immutabletrigger, отказ повреждённого dump и граница retention прошли. ProductionCompose/Caddy валидны; реальный502 не вывел dummyinviteURI/cookie ни вstdout, ниstderr. Собственные fixturecontainers/volumes удалены. Новый productionDocker buildlinux/amd64/runtime smoke прошёл: migrateдоapp/повторбездубликатов/readiness/nonroot/read_only/static/Origin/hostcookie и безопасная503 после остановки собственнойisolatedsoon_test; fixturesудалены.
- GitHub workflow подготовлен: audit → lint/format/typecheck/build/unit → integration → managedE2E → ops. Фактического запуска GitHub ещё нет, remote не подключён.

## Предыдущие дополнительные проверки
- До рефакторинга были40просмотров10состояний «Клуба скоро» на320/360/800/1280px, затем16просмотров регистрации; horizontaloverflow0/JSerrors0. Снимки в docs/design сохранены. На текущем этапе эти визуальные наборы отдельно не повторялись.
- До рефакторинга дополнительно сверялись lostverification-response/Set-Cookie, lostsave-response, siblinglogout/deletion; текущие integration/E2E подтверждают основной сохранённый контракт. Макеты регистрации — архив, не реальный auth.

## Что остаётся
- Реальные Android Chrome, Samsung Internet, iOS Safari, публичныйHTTPS, внешняя доставка на настоящий ящик и пилот не выполнены.
- Scheduler и внешнее зашифрованное хранилище backups не подключены; инструкции готовы в docs/DEPLOYMENT.md. Провайдер/домен не выбраны.
- Точный timing polling в скрытой вкладке/Retry-After пока не имеет отдельного browserтеста; логика сохранена и проверена по коду.
- Команды/параметры — tests/README.md, приёмка — docs/ACCEPTANCE.md. E2E и integration запускать последовательно. Секреты, коды, cookie и приглашения в журнал не писать.

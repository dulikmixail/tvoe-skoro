# REST API

Аккаунты добавлены2октября2026: [контракт регистрации и личных ответов](registration/API.md), [SMTP](registration/EMAIL.md). Гостевой сценарий ниже сохранён. Для чтения/повтора отправки уже явно привязанного участия `/sessions/:id` и `/results` принимают также аккаунтную cookie; неподтверждённый вход не даёт доступа к чужой или другой гостевой комнате. `/invitations/:token` предлагает resume владельцу привязанного участия. Создание новых комнат остаётся гостевым и не импортирует их в аккаунт автоматически.

Все пути начинаются с `/api`. JSON и время ISO 8601 UTC. Frontend и API обслуживаются под одним origin. Все изменяющие запросы требуют заголовок `Origin`, в точности равный `APP_ORIGIN`; браузер добавляет его автоматически. CORS для сторонних сайтов отсутствует. JSON ограничен 16 КБ; ответы API имеют `Cache-Control: no-store`.

Все `/api` запросы до разбора тела и обращения к БД ограничены300/минуту на IP (`RATE_API_IP_MINUTE`). Дорогие чтения архива/истории, статус сохранения, сохранение и изменения личных данных делят бюджет60/минуту на аккаунт или гостя (`RATE_EXPENSIVE_IDENTITY_MINUTE`); более узкие лимиты остаются. `429` содержит `Retry-After`. Лимиты памяти рассчитаны на один backend. SQL runtime:10с на statement,3с на lock,15с на простаивающую транзакцию. Неожиданная500 содержит безопасный `requestId` и `X-Request-ID`; сервер пишет только этот ID и фиксированную категорию, без URL, SQL, cookie и ответов.

## Авторизация и маршруты

| Метод | Путь | Успех | Доступ / ответ |
|---|---|---|---|
| POST | `/guest` | 204 | Создать/подтвердить гостя, выставить HttpOnly cookie; JSON отсутствует |
| POST | `/sessions` | 201 | Cookie; `{sessionId, inviteUrl, expiresAt}` |
| GET | `/invitations/:token` | 200 | Приглашение; `{expiresAt, questionSetVersion, action}`; `sessionId` только для `resume` |
| POST | `/invitations/:token/join` | 200 | Cookie + приглашение; `{sessionId}`; повтор своего входа безопасен |
| GET | `/sessions/:id` | 200 | Только участник; состояние комнаты |
| POST | `/sessions/:id/submit` | 200 | Только участник; окончательная отправка, ответ — состояние |
| GET | `/sessions/:id/results` | 200 | Только участник после завершения обоими; сравнения |
| GET | `/health` | 200 | `{status: "ok"}` при доступной БД; иначе 503 |

Гостевой токен никогда не возвращается в JSON. Cookie в production: `__Host-soon_guest`, HttpOnly, Secure, SameSite=Lax, Path=/, без Domain. Локальная HTTP cookie `soon_guest_dev` включается только при `NODE_ENV=development`. Срок гостя — 7 дней, продлевается при создании комнаты и успешном входе. Пригласительный токен позволяет занять место; самостоятельного доступа к ответам не даёт.

`action` приглашения: `join`, `resume` для уже участвующего браузера, `unavailable` для занятого места. GET не создаёт гостя и не занимает место.

## Состояние комнаты

```json
{
  "sessionId": "UUID",
  "status": "waiting_for_partner",
  "expiresAt": "2026-09-22T10:00:00.000Z",
  "questionSetVersion": "time-ru-v1",
  "questions": [
    {
      "id": "call_soon",
      "context": "Вы переписываетесь вечером, вопрос несрочный. Человек пишет: «Скоро перезвоню».",
      "text": "Через сколько минут ты ожидаешь звонка?",
      "minMinutes": 0,
      "maxMinutes": 180,
      "step": 1
    }
  ],
  "self": { "slot": 1, "status": "answering", "answers": null },
  "partnerStatus": "not_joined",
  "inviteUrl": "https://your-domain.example/join/INVITATION_TOKEN"
}
```

Массив `questions` в реальном ответе содержит все пять вопросов; здесь сокращён. `status`: `waiting_for_partner`, `in_progress`, `ready`. Истёкшая комната вместо состояния возвращает 410. `self.status`: `answering` / `submitted`; `self.answers` равно null до отправки. `partnerStatus`: `not_joined` / `answering` / `submitted`. `inviteUrl` возвращается только создателю. Ни состояние, ни ошибки не содержат чужих ответов.

## Окончательная отправка

```json
{
  "questionSetVersion": "time-ru-v1",
  "answers": [
    { "questionId": "call_soon", "minMinutes": 10, "maxMinutes": 20 },
    { "questionId": "late_a_little", "minMinutes": 5, "maxMinutes": 10 },
    { "questionId": "short_visit", "minMinutes": 30, "maxMinutes": 60 },
    { "questionId": "get_ready_quickly", "minMinutes": 5, "maxMinutes": 15 },
    { "questionId": "free_in_a_bit", "minMinutes": 3, "maxMinutes": 10 }
  ]
}
```

Нужны ровно пять известных ID без дублей и дополнительных полей. Только целые числовые минуты, min ≤ max, в границах и с шагом вопроса. Порядок ответов при отправке произвольный. Повтор с теми же значениями возвращает 200, время отправки не изменяется. Другое допустимое содержимое после отправки — 409 `ANSWERS_LOCKED`. Недопустимый запрос — 400. Сохранение атомарно.

## Результат

```json
{
  "sessionId": "UUID",
  "questionSetVersion": "time-ru-v1",
  "questions": [],
  "comparisons": [
    {
      "questionId": "call_soon",
      "yourRange": { "minMinutes": 10, "maxMinutes": 20 },
      "partnerRange": { "minMinutes": 20, "maxMinutes": 30 },
      "relation": "overlap",
      "intersection": { "minMinutes": 20, "maxMinutes": 20 }
    }
  ]
}
```

Массивы сокращены: реальный результат содержит пять вопросов и пять сравнений в их порядке. `relation`: `identical` / `overlap` / `disjoint`; `intersection` — общий интервал или null. Касание границ считается пересечением. `yourRange` зависит от авторизованного участника.

## Ошибки и ограничения

Формат: `{ "code": "…", "message": "…", "fieldErrors": { "поле": "сообщение" } }`. `fieldErrors` присутствует только при ошибках полей. Технические SQL-ошибки и секреты не выдаются.

| HTTP | code | Значение |
|---|---|---|
| 400 | VALIDATION_ERROR | Некорректное тело или ответы |
| 401 | GUEST_SESSION_REQUIRED | Нет действующей cookie |
| 403 | ORIGIN_NOT_ALLOWED | Нет ожидаемого Origin |
| 404 | SESSION_NOT_FOUND | Комната отсутствует или гость не участник |
| 404 | INVITATION_UNAVAILABLE | Приглашение отсутствует/удалено |
| 409 | SESSION_FULL | Место занято другим гостем |
| 409 | ANSWERS_LOCKED | Отправленные ответы неизменяемы |
| 409 | RESULTS_NOT_READY | Не оба участника завершили |
| 410 | SESSION_EXPIRED | Комната истекла до физической очистки |
| 413 | PAYLOAD_TOO_LARGE | JSON больше 16 КБ |
| 429 | RATE_LIMITED | Лимит; пауза в секундах в `Retry-After` |
| 500 | INTERNAL_ERROR | Внутренняя ошибка без деталей |
| 503 | SERVICE_UNAVAILABLE | Проверка готовности БД не прошла |

По умолчанию: создание 10/час на гостя и 60/час на IP; join 30/мин на IP; статус 60/мин на гостя; bootstrap 60/мин на IP. Настройки `RATE_*` перечислены в `.env.example`. Счётчики в памяти одного процесса. Прокси доверяется только по явному `TRUST_PROXY`.

На видимой странице ожидания клиент проверяет статус каждые 5 секунд, после сетевых ошибок — через 10 и 30 секунд, при 429 учитывает `Retry-After`. Скрытая вкладка приостанавливает опрос. Результат, истечение и потеря доступа останавливают его. При неопределённом результате отправки сначала проверяется серверное состояние; черновик сохраняется до подтверждения.

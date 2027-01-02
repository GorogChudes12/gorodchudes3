# API для «Города ЧУДЕС»

Worker — серверная точка для чтения и изменения данных сайта. GitHub token и служебные секреты хранятся только в Cloudflare Worker Secrets.

## Реализовано в `src/index.js`

- `GET /health` — проверка работоспособности.
- `GET /api/content` — чтение JSON-контента из GitHub.
- `POST /api/setup/admin` — однократное создание первого администратора (заголовок `x-setup-secret`).
- `POST /api/admin/login`, `GET /api/admin/me`, `POST /api/admin/logout` — вход по логину и паролю, короткоживущая bearer-сессия (12 часов). Хеш токена хранится в D1; браузер держит исходный токен только в `sessionStorage` текущей вкладки, не в `localStorage`.
- `POST /api/admin/users` — добавление второго администратора авторизованным администратором.
- `GET/PUT /api/admin/content` — чтение актуального контента для админки и публикация изменений в GitHub.
- `POST /api/admin/upload` — загрузка изображений до 8 МБ и MP4/WebM до 20 МБ в GitHub.
- `POST /api/admin/migrate-storage-media` — однократное копирование старых публичных файлов из Supabase Storage в GitHub с заменой URL в контенте только после проверки, что новые файлы уже доступны через GitHub Pages. Допускаются только файлы из `site-images/uploads/`; лимит 8 МБ на файл и 40 МБ на пакет.
- `POST /api/admin/push-subscription` — регистрация push-устройства администратора.
- `POST /api/admin/notifications/change` и `/broadcast` — уведомления другому администратору и посетителям.
- `POST /api/ideas`, `GET /api/ideas/approved`, `POST /api/ideas/push-subscription` — отправка идей, публичная лента и регистрация push автора.
- `GET /api/admin/ideas`, `PATCH/DELETE /api/admin/ideas/:id` — модерация идей.
- `GET/POST /api/likes` — загрузка и переключение лайков историй. В D1 сохраняется SHA-256-хеш анонимного visitor ID, а не исходный идентификатор.
- `POST /api/analytics/visit`, `GET /api/admin/analytics` — посещаемость. Worker хранит SHA-256 visitor ID; исторические сессии хранятся хешированными в `legacy_site_visit_sessions`.

Backend-контур интегрирован в CMS для контента, медиа, идей и аналитики. Push-уведомления вынесены в отдельную Supabase Edge Function `worker-push-bridge`: Worker подписывает каждый запрос HMAC-SHA256, функция проверяет подпись, срок действия и одноразовый nonce, а отправку выполняет с серверными VAPID-ключами. Функция уже развёрнута (версия 4). До установки общего секрета `PUSH_BRIDGE_SECRET` она намеренно отвечает 503. Worker ещё не развёрнут и не влияет на посетителей.

## Bindings

- `DB` — Cloudflare D1 database, схема из `schema.sql`.

## Variables

- `GITHUB_OWNER=GorogChudes12`
- `GITHUB_REPO=gorodchudes3`
- `GITHUB_BRANCH=migration/github-storage`
- `GITHUB_CONTENT_PATH=data/site-content.json`
- `SUPABASE_PROJECT_URL=https://zbiuqqggfiyjmkpbxoes.supabase.co`
- `SUPABASE_PUSH_BRIDGE_URL=https://zbiuqqggfiyjmkpbxoes.supabase.co/functions/v1/worker-push-bridge`
- `SUPABASE_PUBLISHABLE_KEY` — публичный ключ проекта, он уже присутствует в `js/config.js`.
- `EXTRA_ALLOWED_ORIGINS` — необязательные дополнительные origins через запятую. Для Pages preview origin будет `https://gorogchudes12.github.io`.

## Secrets (не записывать в Git)

- `GITHUB_TOKEN` — fine-grained GitHub token с Contents: Read and write только для репозитория `GorogChudes12/gorodchudes3`.
- `ADMIN_SETUP_SECRET` — случайный одноразовый секрет для первичной настройки первого администратора.
- `RATE_LIMIT_SECRET` — отдельный случайный секрет для хеширования ключей ограничителя частоты запросов.
- `PUSH_BRIDGE_SECRET` — общий случайный секрет не менее 32 байт. Его нужно добавить как Worker Secret в Cloudflare и как Edge Function Secret в Supabase с тем же значением. Не помещать в Git, HTML или `js/config.js`.
- Supabase хранит VAPID-ключи и серверный ключ только внутри Edge Function. Не размещать service-role key в браузере.

## Ограничения хранения

Файлы сохраняются коммитами в GitHub. Удаление файла из текущей версии репозитория не удаляет его из истории Git и само по себе не освобождает весь занятый объём. Для реального освобождения места потребуется отдельная очистка истории репозитория. Видео ограничено 20 МБ, изображения — 8 МБ: GitHub — не видеохостинг, каким бы заманчивым ни казалось обратное.

## Развёртывание

1. Создать D1 database с именем `gorod-chudes`.
2. Выполнить `schema.sql` в D1, затем один раз выполнить `seed.sql`: он переносит 1 одобренную идею, 15 лайков, 86 агрегированных строк аналитики и 301 хешированную сессию. Сырые visitor ID не копируются в GitHub; visitor ID лайков и аналитики хешируются SHA-256.
3. Подставить database ID в `wrangler.toml`.
4. Создать `PUSH_BRIDGE_SECRET` локально (PowerShell: `$bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes); $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') }); Write-Output $secret`) и добавить одно и то же значение в Cloudflare Worker Secrets и Supabase → Edge Function Secrets. Само значение не отправлять в переписку и не добавлять в Git.
5. Добавить остальные Worker secrets в Cloudflare Dashboard и проверить, что Supabase Edge Function видит `PUSH_BRIDGE_SECRET`.
6. Развернуть Worker и проверить `/health`, затем проверить авторизацию и тестовую push-рассылку.
7. Настроить Pages preview на ветку `migration/github-storage`, чтобы новые файлы из этой ветки действительно раздавались через GitHub Pages.
8. Только после этого подключать API к preview-сайту.

## Изменения в Supabase, выполненные для push-моста

- Развёрнута Edge Function `worker-push-bridge`, `verify_jwt=false`; доступ защищён собственной HMAC-подписью, а не открытым публичным вызовом.
- Создана `public.push_bridge_nonces` с включённым RLS и закрытым доступом для `anon`/`authenticated`; `service_role` получил только необходимые `INSERT` и `DELETE`.
- В `admin_push_subscriptions` добавлен обязательный `admin_username`, существующие пять подписок сопоставлены с логином. `admin_user_id` стал nullable для новых Worker-подписок; старый RPC продолжает заполнять оба поля.
- Удалён внешний ключ `idea_push_subscriptions.idea_id → idea_submissions.id`: после переноса идей их UUID принадлежат D1, а не старой таблице Supabase.
- Подписки `push_subscriptions`, `admin_push_subscriptions`, `idea_push_subscriptions` и VAPID-ключи остаются в Supabase. Для админских подписок добавлено поле `admin_username`; Worker-мост использует его и не зависит от Supabase Auth.
- Общий секрет `PUSH_BRIDGE_SECRET` ещё требуется добавить вручную в Supabase Edge Function Secrets и Cloudflare Worker Secrets. Пока этого не сделано, отправка из Worker не активируется.

Не добавляйте токены в `js/config.js`, HTML или любые публичные файлы.

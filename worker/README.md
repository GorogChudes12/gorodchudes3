# API для «Города ЧУДЕС»

Worker — серверная точка для чтения и изменения данных сайта. GitHub token, session secret и любые служебные ключи хранятся только в Cloudflare Worker Secrets.

## Реализовано в `src/index.js`

- `GET /health` — проверка работоспособности.
- `GET /api/content` — чтение JSON-контента из GitHub.
- `POST /api/setup/admin` — однократное создание первого администратора (заголовок `x-setup-secret`).
- `POST /api/admin/login`, `GET /api/admin/me`, `POST /api/admin/logout` — вход по логину и паролю, HttpOnly cookie-сессия.
- `POST /api/admin/users` — добавление второго администратора авторизованным администратором.
- `PUT /api/admin/content` — публикация контента в GitHub.
- `POST /api/admin/upload` — загрузка изображений до 8 МБ и MP4/WebM до 20 МБ в GitHub.
- `POST /api/ideas`, `GET /api/ideas/approved` — отправка и публичная лента идей.
- `GET /api/admin/ideas`, `PATCH/DELETE /api/admin/ideas/:id` — модерация идей.
- `POST /api/likes` — переключение лайка истории.
- `POST /api/analytics/visit`, `GET /api/admin/analytics` — посещаемость.

Это начальный backend-контур. Уже добавлены ограничения частоты входа и отправки идей. До включения его на сайте нужно завершить интеграцию всех экранов, добавить тесты, безопасную проверку удаления медиа и связать push-уведомления. Сейчас сайт продолжает использовать прежнюю систему, Worker не развёрнут и не влияет на пользователей.

## Bindings

- `DB` — Cloudflare D1 database, схема из `schema.sql`.

## Variables

- `GITHUB_OWNER=GorogChudes12`
- `GITHUB_REPO=gorodchudes3`
- `GITHUB_BRANCH=migration/github-storage`
- `GITHUB_CONTENT_PATH=data/site-content.json`
- `EXTRA_ALLOWED_ORIGINS` — необязательные дополнительные origins через запятую. Для Pages preview origin будет `https://gorogchudes12.github.io`.

## Secrets (не записывать в Git)

- `GITHUB_TOKEN` — fine-grained GitHub token с Contents: Read and write только для репозитория `GorogChudes12/gorodchudes3`.
- `ADMIN_SETUP_SECRET` — случайный одноразовый секрет для первичной настройки первого администратора.
- `RATE_LIMIT_SECRET` — отдельный случайный секрет для хеширования ключей ограничителя частоты запросов.
- Supabase secrets добавлять только после реализации подписанного Worker-to-Supabase push-моста. Не размещать service-role key в браузере.

## Ограничения хранения

Файлы сохраняются коммитами в GitHub. Удаление файла из текущей версии репозитория не удаляет его из истории Git и само по себе не освобождает весь занятый объём. Для реального освобождения места потребуется отдельная очистка истории репозитория. Видео ограничено 20 МБ, изображения — 8 МБ: GitHub — не видеохостинг, каким бы заманчивым ни казалось обратное.

## Развёртывание

1. Создать D1 database с именем `gorod-chudes`.
2. Выполнить `schema.sql` в D1.
3. Подставить database ID в `wrangler.toml`.
4. Создать secrets в Cloudflare Dashboard.
5. Развернуть Worker и проверить `/health`.
6. Настроить Pages preview на ветку `migration/github-storage`, чтобы новые файлы из этой ветки действительно раздавались через GitHub Pages.
7. Только после этого подключать API к preview-сайту.

Не добавляйте токены в `js/config.js`, HTML или любые публичные файлы.

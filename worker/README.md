# API для «Города ЧУДЕС»

Worker — единственная точка, через которую браузер сможет менять данные и загружать файлы. Секрет GitHub хранится в Cloudflare Worker Secrets, а не в репозитории и не в клиентском JavaScript.

## Требуемые bindings и secrets

Bindings:
- `DB` — Cloudflare D1 database, схема из `schema.sql`.

Variables:
- `GITHUB_OWNER`
- `GITHUB_REPO`
- `GITHUB_BRANCH`
- `GITHUB_CONTENT_PATH`

Secrets (значения не записывать в Git):
- `GITHUB_TOKEN` — fine-grained GitHub token с доступом только к Contents: Read and write в репозитории `GorogChudes12/gorodchudes3`.
- `SESSION_SECRET` — случайный секрет для защиты сессий.
- `ADMIN_SETUP_SECRET` — одноразовый секрет первоначальной настройки администраторов.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — только если Worker будет вызывать защищённые push-функции Supabase. Ключ никогда не должен попадать в браузер.

## Развёртывание

1. Создать D1 database с именем `gorod-chudes`.
2. Выполнить `schema.sql` в D1.
3. Подставить выданный database ID в `wrangler.toml`.
4. Создать secrets в Cloudflare Dashboard.
5. Развернуть Worker и проверить health endpoint.
6. Только после этого включать новый API в превью сайта.

## Важно

Пока Worker не реализован полностью и не развёрнут, сайт не должен переключаться на него. Не добавляйте токены в `js/config.js`, HTML, GitHub Actions variables, которые попадают в клиентский bundle, или любые публичные файлы.

# Інформаційна система автоматизації B2B-продажів та розпізнавання інвентарю закладів харчування засобами комп'ютерного зору

Кваліфікаційна робота (спеціальність 121/F2 «Інженерія програмного забезпечення»). B2B-система для закладів харчування: мобільний застосунок для касира й адміністратора, серверна частина на NestJS і модуль Snap & Sell, який розпізнає страви на фото вітрини через Vision API та формує чернетки лотів. З B2C-модулем (окрема робота) система взаємодіє лише через REST-контракт.

[![Backend CI](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/backend-ci.yml/badge.svg)](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/backend-ci.yml)
[![Mobile CI](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/mobile-ci.yml/badge.svg)](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/mobile-ci.yml)
[![Docs Quality Gate](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/docs-linter.yml/badge.svg)](https://github.com/F2-diploma-project/F2-diploma-project/actions/workflows/docs-linter.yml)

## Документація

- Зведений документ Розділів 1 і 2 (Google Docs): [F2_Diploma_Розділи_1-2_Гуцуляк](https://docs.google.com/document/d/11yym7Yu2vg7pIggLXqZeeUuG1O88exjSY25eENWGJ3A/edit)
- Розділ 1. Аналіз предметної області та постановка задачі: [`docs/1_analysis.md`](docs/1_analysis.md)
- Специфікація вимог (SRS): [`docs/srs.md`](docs/srs.md)
- Розділ 2. Обґрунтування архітектурних рішень та проєктування системи: [`docs/2_design.md`](docs/2_design.md)
- Архітектурні рішення (ADR): [`docs/adr/`](docs/adr/)
- Специфікація API (OpenAPI 3.1): [`docs/api/openapi.yaml`](docs/api/openapi.yaml); контракт із B2C-модулем: [`contracts/b2c-contract.yaml`](contracts/b2c-contract.yaml)
- Діаграма прецедентів (StarUML): [`docs/uml/use-cases.mdj`](docs/uml/use-cases.mdj)
- Зміст документації та календарний план: [`docs/README.md`](docs/README.md)

Документацію в `docs/` перевіряє конвеєр [Docs Quality Gate](.github/workflows/docs-linter.yml): markdownlint із правилами в [`.markdownlint.json`](.markdownlint.json) і власним правилом термінології [`.markdownlint/no-slang.cjs`](.markdownlint/no-slang.cjs) на кожен Pull Request у `main`.

## Структура репозиторію

| Каталог | Вміст |
| --- | --- |
| `src/backend/` | Серверна частина: NestJS API та обробник черги розпізнавання |
| `src/mobile/` | Мобільний застосунок Expo (React Native) для касира й адміністратора |
| `contracts/` | REST-контракт B2B ↔ B2C (OpenAPI) |
| `deploy/` | Розгортання на сервері: Docker Compose, Caddy (HTTPS), автоматичне оновлення сервера |
| `docs/` | Пояснювальна записка, SRS, ADR, специфікація API, UML |

## Технологічний стек

TypeScript · Node.js 24 + NestJS · PostgreSQL · Redis · BullMQ · Expo (React Native) + Expo Router · Jest, Supertest, React Native Testing Library · Docker · GitHub Actions.

## Запуск

Інфраструктура (PostgreSQL, Redis і MinIO), з кореня репозиторію:

```bash
docker compose up -d --wait
```

Серверна частина, з `src/backend/`:

```bash
npm ci && cp .env.example .env && npm run build
npm run keys:generate   # вставити обидва рядки JWT_* у .env; там же задати SEED_PASSWORD
npm run migrate         # створює схему b2b і таблиці з файлів migrations/
npm run seed:dev        # тестовий заклад «Пекарня «Жито»»: admin.maria, cashier.olena і демо-меню
npm run start:dev
```

Перший адміністратор справжнього закладу створюється командою (пароль вводиться в терміналі й не показується):

```bash
npm run admin:create -- --login admin.taras --name "Тарас Бойко" --venue-name "Кав'ярня «Зерно»" --venue-address "вул. Січових Стрільців, 5, Львів" --lat 49.84 --lng 24.03
```

### Фото вітрини: MinIO і Worker

Фото зберігаються в S3-сховищі. Локально це MinIO, він запускається тією самою командою `docker compose up -d --wait` разом із PostgreSQL і Redis. Образ `pgsty/minio` зафіксований за дайджестом: це збірка спільноти, бо офіційного образу `minio/minio` на Docker Hub більше немає. Вона використовується для локальної розробки, CI і на сервері (див. «Розгортання»). Консоль MinIO відкривається на порту 9001. Порти MinIO (9000 і 9001) відкриті лише на `127.0.0.1`, тобто з цього комп'ютера.

Один раз після першого запуску MinIO створіть бакет (з `src/backend/`, після `npm run build`):

```bash
npm run storage:setup
```

Розпізнавання виконує окремий процес — Worker. Він бере завдання з черги Redis, викликає Vision і створює чернетки лотів. API без Worker приймає фото, але не розпізнає їх; ручне створення лота (`POST /v1/venue/lots`) від Worker не залежить.

```bash
npm run start:worker       # зібраний код (після npm run build)
npm run start:worker:dev   # режим розробки, перезапуск при змінах
```

Змінні в `src/backend/.env` (зразок — `.env.example`):

| Змінна | Призначення |
| --- | --- |
| `VISION_PROVIDER` | `fake` (типово) — тестові відповіді без ключа й без мережі; `gemini` — справжнє розпізнавання через Gemini |
| `GEMINI_API_KEY` | Ключ Gemini. Потрібен лише при `VISION_PROVIDER=gemini` (без нього Worker не стартує). Зберігається тільки в `src/backend/.env`, у git не потрапляє |
| `GEMINI_DAILY_LIMIT` | Ліміт викликів Gemini на добу для всієї системи, типово 400 (безкоштовний рівень). Після ліміту нові фото отримують помилку `DAILY_LIMIT_REACHED`. Платний тариф не вмикайте |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Адреса й доступ до сховища фото; значення з `.env.example` збігаються з MinIO з `docker-compose.yml` |

Тести бекенду (`npm test`) потребують запущених PostgreSQL і Redis: міграції застосовуються в окрему схему `b2b_test`, а Redis використовує базу 15.

Мобільний застосунок, з `src/mobile/`:

```bash
npm ci && npx expo start
```

## Розгортання

Система працює на одному безкоштовному сервері Oracle Cloud у Docker Compose: API, Worker, PostgreSQL, Redis, MinIO і Caddy, який дає HTTPS-адресу `https://<IP-з-дефісами>.sslip.io`. Міграції застосовуються автоматично перед кожним запуском API. Після кожного мерджу в `main` із зеленим Backend CI конвеєр [Deploy](.github/workflows/deploy.yml) оновлює сервер. Покрокова інструкція — [`deploy/README.md`](deploy/README.md).

Перевірити збірку локально (з `deploy/`):

```bash
./init-env.sh localhost && docker compose -f docker-compose.prod.yml up -d --build --wait
curl -k https://localhost/v1/health
docker compose -f docker-compose.prod.yml down -v && rm .env
```

## E2E-тести (Maestro)

Сценарії в `src/mobile/.maestro/` проходять застосунок у симуляторі iOS на тестових даних: касир видає замовлення за кодом, адміністратор відкриває форму нового касира. Запуск і вимоги — [`src/mobile/.maestro/README.md`](src/mobile/.maestro/README.md). У CI не запускаються: потрібен macOS-раннер із симулятором.

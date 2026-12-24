# Розгортання на сервері (Oracle Cloud Always Free)

Уся система — API, воркер, PostgreSQL, Redis, MinIO і Caddy (HTTPS) — працює на одному безкоштовному сервері в Docker Compose. Назовні відкрито лише Caddy (порти 80 і 443); база, Redis і сховище фото доступні тільки всередині сервера.

Адреса: `https://<IP-з-дефісами>.sslip.io` (наприклад, для IP `203.0.113.7` — `https://203-0-113-7.sslip.io`). Домен купувати не треба: sslip.io безкоштовно перетворює таку назву на IP, а Caddy сам отримує сертифікат Let's Encrypt.

| Файл | Що робить |
|---|---|
| `docker-compose.prod.yml` | усі сервіси; `migrate` і `storage-setup` виконуються один раз перед API й воркером |
| `Caddyfile` | HTTPS-проксі на API |
| `.env.example` | список налаштувань; справжній `.env` лише на сервері |
| `init-env.sh` | один раз створює `.env` з новими випадковими секретами |
| `deploy.sh` | збирає образ, застосовує міграції, перезапускає, перевіряє `/v1/health` |
| `../.github/workflows/deploy.yml` | після зеленого Backend CI на `main` копіює код на сервер і запускає `deploy.sh` |

## 1. Сервер в Oracle Cloud (робить Марія)

1. Зареєструватися на <https://www.oracle.com/cloud/free/>. Домашній регіон обрати один раз (напр. Germany Central (Frankfurt)) — змінити потім не можна. Картку просять лише для перевірки особи. **Ніколи не натискати «Upgrade to Pay As You Go»** — тоді нічого не списується.
2. Menu → Compute → Instances → **Create instance**:
   - Image: **Canonical Ubuntu 24.04**.
   - Shape: **Ampere → VM.Standard.A1.Flex**, 2 OCPU, 12 GB (позначка «Always Free-eligible»).
   - Networking: створити нову VCN з публічною підмережею, **Assign a public IPv4 address** — так.
   - Add SSH keys → **Paste public keys** — вставити вміст `~/.ssh/f2_oracle.pub` (ключ створює Claude на вашому Mac).
   - Якщо пише «Out of capacity» — спробувати іншу Availability Domain або пізніше.
3. Відкрити порти: Instance → підмережа → **Security Lists → Default Security List → Add Ingress Rules**: Source `0.0.0.0/0`, TCP, Destination port `80`; і ще одне правило з портом `443`.
4. Скопіювати **Public IP address** сервера і сказати Claude (IP — не секрет).

## 2. Перше налаштування сервера (робить Claude по SSH)

```bash
ssh -i ~/.ssh/f2_oracle ubuntu@<IP>
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 rsync
sudo usermod -aG docker ubuntu
# Образ Ubuntu в Oracle має власний брандмауер: відкрити 80 і 443 і в ньому.
sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

Код на сервер уперше копіюється так само, як це робить workflow (з кореня репозиторію на Mac):

```bash
rsync -az --relative --exclude .env --exclude node_modules --exclude dist -e 'ssh -i ~/.ssh/f2_oracle' deploy src/backend ubuntu@<IP>:b2b/
```

Далі на сервері:

```bash
cd ~/b2b/deploy && ./init-env.sh <IP>   # створює .env з секретами; повторно не перезаписує
nano .env                               # Марія вписує POSTER_APPLICATION_SECRET (і за бажання GEMINI_API_KEY)
./deploy.sh                             # збирає й запускає; наприкінці — «Deployed: https://…»
```

Адміністратор закладу (пароль вводиться в терміналі й не показується):

```bash
docker compose -f docker-compose.prod.yml run --rm api node dist/cli/create-admin.js \
  --login admin.maria --name "<ім’я та прізвище>" --venue-name "<назва>" --venue-address "<адреса>" --lat 49.84 --lng 24.03
```

Оператор платформи — так само з `dist/cli/create-operator.js`.

## 3. Автодеплой із GitHub (робить Марія, один раз)

Ключ для GitHub Actions — окремий (`~/.ssh/f2_deploy`, створює Claude; публічна частина додається на сервер у `~/.ssh/authorized_keys`). Секрети вписуються командами нижче у вашому терміналі — значення не потрапляють у чат:

```bash
gh secret set DEPLOY_HOST --body "<IP>"
gh secret set DEPLOY_USER --body "ubuntu"
gh secret set DEPLOY_SSH_KEY < ~/.ssh/f2_deploy
ssh-keyscan -t ed25519 <IP> | gh secret set DEPLOY_KNOWN_HOSTS
```

Після цього кожен мердж у `main` із зеленим Backend CI сам оновлює сервер. Вручну: GitHub → Actions → Deploy → Run workflow (лише з `main`).

## 4. Вебхук Poster

У кабінеті розробника Poster (ваш застосунок → налаштування) вказати адресу вебхука:

`https://<IP-з-дефісами>.sslip.io/v1/pos/poster/webhooks`

`POSTER_APPLICATION_SECRET` у `deploy/.env` має збігатися із секретом цього застосунку; без нього адреса відповідає 404 (вебхук вимкнено). Перевірка: змінити товар у тестовому закладі й подивитися журнал — `docker compose -f docker-compose.prod.yml logs api --since 5m | grep -i poster`.

## 5. Застосунок проти сервера

У `src/mobile/.env`: `EXPO_PUBLIC_DATA_SOURCE=api` і `EXPO_PUBLIC_API_URL=https://<IP-з-дефісами>.sslip.io`, потім `npx expo start --ios`.

## Перевірка після розгортання (E2E)

`E2E_PASSWORD=<пароль> ./e2e-seed.sh` створює тестовий заклад із лотом і замовленням; далі сценарії Maestro в режимі API — див. `src/mobile/.maestro/README.md`, розділ «Режим API».

## Обслуговування

- Стан: `docker compose -f docker-compose.prod.yml ps`; журнали: `… logs -f api worker`.
- Резервна копія бази: `docker compose -f docker-compose.prod.yml exec postgres pg_dump -U b2b b2b > backup.sql`.
- Не видаляти `deploy/.env` і не міняти в ньому `QR_TOKEN_SECRET` / `POS_TOKEN_ENCRYPTION_KEY`: видані QR-коди й збережені токени каси перестануть працювати.

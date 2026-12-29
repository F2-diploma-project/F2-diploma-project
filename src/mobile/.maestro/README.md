# Сценарії Maestro

Автоматично «проклікують» застосунок у симуляторі iOS (Expo Go) на тестових даних заглушки.

- `cashier-redeem-by-code.yaml` — касир видає замовлення за кодом `K7Q4M2`.
- `admin-new-cashier.yaml` — адміністратор відкриває форму «Новий касир».

Запуск (з `src/mobile/`):

1. Один раз: Java 17 (`brew install openjdk@17`, потім `sudo ln -sfn /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk /Library/Java/JavaVirtualMachines/openjdk-17.jdk`) і Maestro (`curl -fsSL "https://get.maestro.mobile.dev" | bash`, ставиться в `~/.maestro`), новий термінал.
2. `npx expo start --ios` — застосунок у симуляторі (режим заглушки, без `src/mobile/.env` з `api`).
3. В іншому вікні терміналу: `maestro test .maestro/` — очікуваний результат `2/2 Flows Passed`.

Останній запуск: 2026-12-23, Maestro 2.14.0, iPhone 17 (iOS 26.5) — `2/2 Flows Passed` за 44 с.

У CI не запускається: потрібен macOS-раннер із симулятором.

## Режим API (справжній сервер)

Папка `api/` — ті самі потоки на справжньому бекенді: адміністратор бачить опублікований лот і касира, касир видає замовлення за кодом. За замовчуванням (`maestro test .maestro/`) вони не запускаються.

1. Тестові дані на сервері (з `deploy/`, пароль 12+ символів, у git не потрапляє): `E2E_PASSWORD=<пароль> ./e2e-seed.sh` — створює тестовий заклад «Тестовий заклад E2E» (`admin.e2e`, `cashier.e2e`), лот і замовлення та друкує параметри для сценаріїв.
2. Застосунок у режимі API: `EXPO_PUBLIC_DATA_SOURCE=api EXPO_PUBLIC_API_URL=https://<адреса сервера> npx expo start --ios`.
3. Запуск (параметри — з виводу кроку 1):

```bash
maestro test .maestro/api/admin-lots-staff.yaml .maestro/api/cashier-redeem.yaml \
  -e ADMIN_LOGIN=admin.e2e -e CASHIER_LOGIN=cashier.e2e -e "CASHIER_NAME=Тест Касир" \
  -e "LOT_NAME=Круасан з маслом" -e ORDER_CODE=<код> -e PASSWORD=<пароль>
```

Перевірено 2026-12-24 на серверній збірці `deploy/` на Mac: `2/2 Flows Passed`. Кожне замовлення видається один раз — для повторного запуску знову виконайте крок 1.

# Сценарії Maestro

Автоматично «проклікують» застосунок у симуляторі iOS (Expo Go) на тестових даних заглушки.

- `cashier-redeem-by-code.yaml` — касир видає замовлення за кодом `K7Q4M2`.
- `admin-new-cashier.yaml` — адміністратор відкриває форму «Новий касир».

Запуск (з `src/mobile/`):

1. Один раз: встановити Java 17+ і Maestro — `curl -fsSL "https://get.maestro.mobile.dev" | bash`.
2. `npx expo start --ios` — застосунок у симуляторі (режим заглушки, без `src/mobile/.env` з `api`).
3. В іншому вікні терміналу: `maestro test .maestro/`.

У CI не запускається: потрібен macOS-раннер із симулятором.

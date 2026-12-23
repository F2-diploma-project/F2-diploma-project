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

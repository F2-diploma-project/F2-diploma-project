import { useState } from "react";
import { ConfirmDialog } from "../../components/ui";
import type { OfflineQueue } from "../../data/offline/queue";

/**
 * Вийти з невідправленими видачами не можна (рішення Марії 2026-12-29, PRD 8, FR-8.20): інакше вони загубляться.
 * Замість виходу — пояснення й «Відправити зараз».
 */
export function useSignOutGuard(
  signOut: () => void,
  deps: { queue: Pick<OfflineQueue, "count">; sendNow: () => void },
) {
  // Кількість окремо від видимості: поки діалог згасає, у заголовку не має зʼявитися «0».
  const [blocked, setBlocked] = useState(0);
  const [visible, setVisible] = useState(false);
  const onSignOut = () => {
    void deps.queue
      .count()
      // Не вдалося прочитати чергу: черга під час виходу не стирається, тож вихід безпечний.
      .catch(() => 0)
      .then((n) => {
        if (n === 0) return signOut();
        setBlocked(n);
        setVisible(true);
      });
  };
  const dialog = (
    <ConfirmDialog
      testID="sign-out-blocked-dialog"
      visible={visible}
      icon="sync"
      title={`Видачі ще не відправлено: ${blocked}`}
      text="Вийти можна, коли їх буде відправлено. Перевірте звʼязок і спробуйте ще раз."
      confirmLabel="Відправити зараз"
      cancelLabel="Зрозуміло"
      onConfirm={() => {
        setVisible(false);
        deps.sendNow();
      }}
      onCancel={() => setVisible(false)}
    />
  );
  return { onSignOut, dialog };
}

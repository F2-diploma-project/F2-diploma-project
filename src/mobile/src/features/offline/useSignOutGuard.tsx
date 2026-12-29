import { useState } from 'react';
import { ConfirmDialog } from '../../components/ui';
import type { OfflineQueue } from '../../data/offline/queue';

/**
 * Вийти з невідправленими видачами не можна (рішення Марії 2026-12-29, PRD 8, FR-8.20): інакше вони загубляться.
 * Замість виходу — пояснення й «Відправити зараз».
 */
export function useSignOutGuard(signOut: () => void, deps: { queue: Pick<OfflineQueue, 'count'>; sendNow: () => void }) {
  const [blocked, setBlocked] = useState(0);
  const onSignOut = () => {
    void deps.queue.count().then((n) => (n > 0 ? setBlocked(n) : signOut()));
  };
  const dialog = (
    <ConfirmDialog
      testID="sign-out-blocked-dialog"
      visible={blocked > 0}
      icon="sync"
      title={`Видачі ще не відправлено: ${blocked}`}
      text="Вийти можна, коли їх буде відправлено. Перевірте звʼязок і спробуйте ще раз."
      confirmLabel="Відправити зараз"
      cancelLabel="Зрозуміло"
      onConfirm={() => {
        setBlocked(0);
        deps.sendNow();
      }}
      onCancel={() => setBlocked(0)}
    />
  );
  return { onSignOut, dialog };
}

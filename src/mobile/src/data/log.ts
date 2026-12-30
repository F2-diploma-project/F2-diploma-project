/**
 * Збій, який застосунок пережив без повідомлення людині (повтор буде пізніше), але який не можна мовчки ковтати:
 * під час розробки він видно в журналі Metro, у зібраному застосунку — у системному журналі пристрою.
 * Ніколи не передавайте сюди коди видачі, паролі чи токени.
 */
export function reportError(event: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  console.warn(`[${event}] ${reason}`);
}

/** Пошук за назвою: без урахування регістру й зайвих пробілів по краях. Порожній запит повертає все. */
export function filterByName<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLocaleLowerCase('uk');
  if (!q) return [...items];
  return items.filter((i) => i.name.toLocaleLowerCase('uk').includes(q));
}

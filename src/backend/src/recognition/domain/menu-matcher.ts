export interface MenuNameEntry {
  id: string;
  name: string;
}

/** trim, lowercase, collapse runs of whitespace into one space. Inner spaces are kept. */
export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function matchMenuItem<T extends MenuNameEntry>(name: string, menu: readonly T[]): T | null {
  const wanted = normalizeName(name);
  return menu.find((entry) => normalizeName(entry.name) === wanted) ?? null;
}

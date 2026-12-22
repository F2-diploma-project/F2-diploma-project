/**
 * CSV the way Excel with Ukrainian settings opens it: UTF-8 with a byte order mark, `;` between cells,
 * a decimal comma in money, CRLF line ends. No library: the format is this small.
 */

const BOM = '﻿';
const SEPARATOR = ';';
/** A cell starting with one of these is run as a formula by spreadsheets (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[;"\r\n]/;

export function formatMoney(minor: number): string {
  return `${String(Math.trunc(minor / 100))},${String(minor % 100).padStart(2, '0')}`;
}

export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(rows: string[][]): string {
  return BOM + rows.map((row) => row.map(csvCell).join(SEPARATOR) + '\r\n').join('');
}

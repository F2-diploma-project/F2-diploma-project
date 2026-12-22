import { csvCell, formatMoney, toCsv } from './csv';

describe('CSV for the accountant', () => {
  it('formats kopecks as hryvnias with a decimal comma', () => {
    expect(formatMoney(4750)).toBe('47,50');
    expect(formatMoney(5)).toBe('0,05');
    expect(formatMoney(0)).toBe('0,00');
    expect(formatMoney(1234500)).toBe('12345,00');
  });

  it('quotes cells with the separator, quotes or line breaks', () => {
    expect(csvCell('Круасан')).toBe('Круасан');
    expect(csvCell('Сир; "Гауда"')).toBe('"Сир; ""Гауда"""');
    expect(csvCell('два\nрядки')).toBe('"два\nрядки"');
  });

  it('neutralises cells Excel would run as a formula', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+380')).toBe("'+380");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell('=A1;B1')).toBe(`"'=A1;B1"`);
  });

  it('starts with a byte order mark, separates by semicolons and ends lines with CRLF', () => {
    const text = toCsv([['Дата', 'Позиція'], ['2026-12-21', 'Сир; м’який']]);
    expect(text.startsWith('﻿')).toBe(true);
    expect(text.slice(1)).toBe('Дата;Позиція\r\n2026-12-21;"Сир; м’який"\r\n');
  });
});

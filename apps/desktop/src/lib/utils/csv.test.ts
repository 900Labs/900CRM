import { describe, expect, it } from 'vitest';

import { buildCSV, parseCSV } from './csv';

describe('spreadsheet-safe CSV', () => {
  it('uses the same trimmed source keys and ordinary values as the core importer', () => {
    expect(parseCSV(' First Name , "City" \n Ana , Zürich \n')).toEqual({
      headers: ['First Name', 'City'],
      rows: [{ 'First Name': 'Ana', City: 'Zürich' }],
      count: 1,
      warnings: [],
    });
  });

  it('protects formula-like text and phone numbers while preserving numbers', () => {
    const row = {
      '=Heading': '  =1+1',
      phone: '+41 79 123 45 67',
      literal: "'=kept",
      numeric: -125.25,
      text: '\r\n@value, "quoted" ',
    };
    const csv = buildCSV([row], Object.keys(row));

    expect(csv).toContain("'=Heading,phone,literal,numeric,text,__900crm_csv_formula_escaped_v1:0");
    expect(csv).toContain("'  =1+1,'+41 79 123 45 67,'=kept,-125.25,");
    expect(csv).toContain('"\'\r\n@value, ""quoted"" ",0:1:4');
    expect(parseCSV(csv)).toEqual({
      headers: Object.keys(row),
      rows: [{ ...row, numeric: '-125.25' }],
      count: 1,
      warnings: [],
    });
  });

  it('understands core export metadata without treating external apostrophes as escapes', () => {
    const protectedCsv = 'first_name,phone,__900crm_csv_formula_escaped_v1\r\n\'@row,\'+1234,0:1\r\n';
    expect(parseCSV(protectedCsv)).toMatchObject({
      headers: ['first_name', 'phone'],
      rows: [{ first_name: '@row', phone: '+1234' }],
      warnings: [],
    });
    expect(parseCSV("first_name\n'=literal\n").rows[0].first_name).toBe("'=literal");
    expect(buildCSV([{ numeric: -2, literal: "'=literal" }], ['numeric', 'literal']))
      .toBe("numeric,literal\n-2,'=literal");
    expect(parseCSV(protectedCsv.replace('0:1', '0:2')).warnings).toHaveLength(1);
  });
});

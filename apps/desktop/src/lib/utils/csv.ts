/**
 * src/lib/utils/csv.ts — Client-side CSV parsing and building for 900CRM.
 *
 * Used to preview import files before sending data to the Rust backend.
 * Handles quoted fields, escaped quotes, and various line endings.
 *
 * @module utils/csv
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** A parsed CSV row: header name → field value. */
export type CSVRow = Record<string, string>;

/** Result of parseCSV. */
export interface ParseCSVResult {
  /** Column headers (first row). */
  headers: string[];
  /** Data rows (excluding header). */
  rows: CSVRow[];
  /** Total row count (excluding header). */
  count: number;
  /** Any parsing warnings. */
  warnings: string[];
}

/** Column mapping: source header → target field name, or null to skip. */
export type ColumnMapping = Record<string, string | null>;

const ESCAPE_COLUMN = '__900crm_csv_formula_escaped_v1';

function formulaLike(value: string): boolean {
  return /^(?:[\p{White_Space}\uFEFF\u200B])*[=+\-@＝＋－＠\t\r\n]/u.test(value);
}

function restoreEscapedCells(cells: string[], metadata: string): boolean {
  if (!metadata) return true;

  const indexes = new Set<number>();
  for (const index of metadata.split(':')) {
    const column = Number(index);
    if (!/^\d+$/.test(index) || column >= cells.length || indexes.has(column)) return false;
    const value = cells[column];
    if (!value.startsWith("'") || !formulaLike(value.slice(1))) return false;
    indexes.add(column);
  }
  for (const column of indexes) cells[column] = cells[column].slice(1);
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Parser
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse a CSV string into structured rows.
 *
 * Handles:
 *   - Quoted fields (double-quote, with escaped "" inside)
 *   - Fields with commas and newlines inside quotes
 *   - Windows (\r\n), Unix (\n), and Mac (\r) line endings
 *   - Empty fields and trailing commas
 *
 * @param text  Raw CSV text
 * @returns     ParseCSVResult
 */
export function parseCSV(text: string): ParseCSVResult {
  const warnings: string[] = [];

  if (!text || !text.trim()) {
    return { headers: [], rows: [], count: 0, warnings: ['Empty input'] };
  }

  const allRows = splitCSVRows(text.replace(/^\uFEFF/, ''));

  if (allRows.length === 0) {
    return { headers: [], rows: [], count: 0, warnings: ['No rows found'] };
  }

  const headers = parseCSVRow(allRows[0]);
  const lastHeader = headers.at(-1);
  const protectedExport = lastHeader === ESCAPE_COLUMN || lastHeader?.startsWith(`${ESCAPE_COLUMN}:`);
  if (protectedExport) {
    headers.pop();
    if (!restoreEscapedCells(headers, lastHeader?.slice(ESCAPE_COLUMN.length + 1) ?? '')) {
      return { headers: [], rows: [], count: 0, warnings: ['Invalid 900CRM CSV formula escape metadata'] };
    }
  } else {
    // The core trims ordinary CSV headers before matching wizard source keys.
    for (let i = 0; i < headers.length; i++) headers[i] = headers[i].trim();
  }

  if (headers.length === 0) {
    return { headers: [], rows: [], count: 0, warnings: ['No headers found'] };
  }

  const rows: CSVRow[] = [];

  for (let i = 1; i < allRows.length; i++) {
    const raw = allRows[i];
    if (!raw.trim()) continue;

    const cells = parseCSVRow(raw);
    if (protectedExport) {
      const metadata = cells.pop() ?? '';
      if (cells.length !== headers.length || !restoreEscapedCells(cells, metadata)) {
        warnings.push(`Row ${i + 1}: invalid 900CRM CSV formula escape metadata`);
      }
    }

    if (cells.length !== headers.length) {
      warnings.push(`Row ${i + 1}: expected ${headers.length} columns, got ${cells.length}`);
    }

    const row: CSVRow = {};
    for (let j = 0; j < headers.length; j++) {
      const value = cells[j] ?? '';
      row[headers[j]] = protectedExport ? value : value.trim();
    }

    rows.push(row);
  }

  return { headers, rows, count: rows.length, warnings };
}

/**
 * Split CSV text into logical rows, respecting quoted multi-line fields.
 */
function splitCSVRows(text: string): string[] {
  const rows: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        // The row parser handles escape sequences after the row is split.
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      rows.push(current);
      current = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else {
      current += ch;
    }
  }

  if (current) rows.push(current);

  return rows;
}

/**
 * Parse a single CSV row into an array of field values.
 * Strips surrounding quotes and unescapes "" → ".
 */
function parseCSVRow(row: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  let i = 0;

  while (i < row.length) {
    const ch = row[i];

    if (ch === '"') {
      if (inQuotes && row[i + 1] === '"') {
        current += '"';
        i += 2;
        continue;
      }
      inQuotes = !inQuotes;
      i++;
      continue;
    }

    if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  fields.push(current);
  return fields;
}

// ─────────────────────────────────────────────────────────────────────────────
// Builder
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a CSV string from an array of row objects and column definitions.
 *
 * @param rows     Array of data objects
 * @param columns  Array of keys to include as columns (in order)
 * @returns        CSV string including header row
 */
export function buildCSV(rows: Record<string, unknown>[], columns: string[]): string {
  const asCells = (values: unknown[]) => {
    const indexes: number[] = [];
    const cells = values.map((value, index) => {
      const text = value == null ? '' : String(value);
      const numeric = typeof value === 'number' && Number.isFinite(value);
      if (!numeric && formulaLike(text)) indexes.push(index);
      return escapeSpreadsheetCsvCell(text, numeric);
    });
    return { cells, indexes };
  };
  const header = asCells(columns);
  const data = rows.map((row) => asCells(columns.map((column) => row[column])));
  if (header.indexes.length || data.some(({ indexes }) => indexes.length)) {
    const metadata = header.indexes.length ? `${ESCAPE_COLUMN}:${header.indexes.join(':')}` : ESCAPE_COLUMN;
    header.cells.push(metadata);
    for (const { cells, indexes } of data) cells.push(indexes.join(':'));
  }
  return [header, ...data].map(({ cells }) => cells.join(',')).join('\n');
}

/** Escape a spreadsheet cell before applying ordinary CSV string quoting. */
export function escapeSpreadsheetCsvCell(value: string, numeric = false): string {
  const safeNumeric = numeric && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
    && Number.isFinite(Number(value));
  const text = !safeNumeric && formulaLike(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// ─────────────────────────────────────────────────────────────────────────────
// Column mapping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Suggest an automatic column mapping by fuzzy-matching source headers
 * to target field names.
 *
 * Checks for exact matches (case-insensitive), then partial matches.
 *
 * @param sourceHeaders  Column names from the uploaded CSV
 * @param targetFields   CRM field names to map to
 * @returns              ColumnMapping suggestion (may have nulls for unmapped)
 */
export function mapColumns(
  sourceHeaders: string[],
  targetFields: string[]
): ColumnMapping {
  const mapping: ColumnMapping = {};

  for (const header of sourceHeaders) {
    const normalized = header.toLowerCase().trim();

    // Try exact match first
    const exact = targetFields.find((f) => f.toLowerCase() === normalized);
    if (exact) {
      mapping[header] = exact;
      continue;
    }

    // Try partial match (header contains field or field contains header)
    const partial = targetFields.find(
      (f) =>
        normalized.includes(f.toLowerCase()) ||
        f.toLowerCase().includes(normalized)
    );

    mapping[header] = partial ?? null;
  }

  return mapping;
}

/**
 * Apply a column mapping to CSV rows, renaming keys and dropping nulls.
 *
 * @param rows     Parsed CSV rows
 * @param mapping  Column mapping (source header → target field or null)
 * @returns        Rows with remapped keys
 */
export function applyMapping(
  rows: CSVRow[],
  mapping: ColumnMapping
): Record<string, string>[] {
  return rows.map((row) => {
    const remapped: Record<string, string> = {};
    for (const [source, target] of Object.entries(mapping)) {
      if (target !== null && source in row) {
        remapped[target] = row[source];
      }
    }
    return remapped;
  });
}

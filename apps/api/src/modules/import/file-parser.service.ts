import { Injectable, BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import * as crypto from 'crypto';
import { parse as csvParse } from 'csv-parse/sync';
import * as ExcelJS from 'exceljs';
import { CANONICAL_IMPORT_FIELDS, ColumnMappingConfig } from '@platform/shared-types';

export interface ParsedFileResult {
  fileHashSha256: string;
  fileSizeBytes: number;
  headers: string[];
  sampleRows: Record<string, any>[];
  allRows: Record<string, any>[];
}

/** Hard limits that keep a single upload from exhausting memory. */
export const IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const IMPORT_MAX_ROWS = 20_000;

@Injectable()
export class FileParserService {
  /**
   * Computes SHA-256 hash of a file buffer to guarantee deduplication
   */
  public computeHash(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  /**
   * Parse a CSV/TSV or .xlsx buffer into records keyed by header.
   *
   * - CSV: UTF-8 BOM stripped, delimiter auto-detected (, ; tab |).
   * - XLSX: cells read by value (formula results, dates as YYYY-MM-DD,
   *   rich text flattened); columns keep their position even when a header
   *   cell is blank; duplicate headers are made unique.
   * - Legacy .xls (binary) is rejected with a clear message.
   */
  public async parseBuffer(buffer: Buffer, fileName: string): Promise<ParsedFileResult> {
    const fileHashSha256 = this.computeHash(buffer);
    const fileSizeBytes = buffer.length;
    if (fileSizeBytes > IMPORT_MAX_FILE_BYTES) {
      throw new PayloadTooLargeException(`File is larger than ${IMPORT_MAX_FILE_BYTES / 1024 / 1024} MB. Split it into smaller files.`);
    }
    const lowerName = (fileName || '').toLowerCase();

    let headers: string[] = [];
    let allRows: Record<string, any>[] = [];

    if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
      ({ headers, rows: allRows } = this.parseDelimited(buffer, lowerName));
    } else if (lowerName.endsWith('.xlsx')) {
      ({ headers, rows: allRows } = await this.parseXlsx(buffer));
    } else if (lowerName.endsWith('.xls')) {
      throw new BadRequestException('Old Excel 97-2003 (.xls) files are not supported. Open the file in Excel and save it as .xlsx or CSV.');
    } else {
      throw new BadRequestException(`Unsupported file format: ${fileName}. Please upload an .xlsx or .csv file.`);
    }

    if (headers.length === 0) {
      throw new BadRequestException('Could not find a header row in the file.');
    }
    if (allRows.length === 0) {
      throw new BadRequestException('Uploaded file does not contain any readable data rows.');
    }
    if (allRows.length > IMPORT_MAX_ROWS) {
      throw new PayloadTooLargeException(`File has ${allRows.length} rows; the limit is ${IMPORT_MAX_ROWS} per import. Split it into smaller files.`);
    }

    return { fileHashSha256, fileSizeBytes, headers, sampleRows: allRows.slice(0, 5), allRows };
  }

  private uniqueHeaders(raw: string[]): string[] {
    const seen = new Map<string, number>();
    return raw.map((h, i) => {
      const base = String(h ?? '').replace(/\s+/g, ' ').trim() || `Column ${i + 1}`;
      const n = (seen.get(base.toLowerCase()) || 0) + 1;
      seen.set(base.toLowerCase(), n);
      return n === 1 ? base : `${base} (${n})`;
    });
  }

  private parseDelimited(buffer: Buffer, lowerName: string): { headers: string[]; rows: Record<string, any>[] } {
    if (buffer.subarray(0, 4096).includes(0)) {
      throw new BadRequestException('The file looks binary, not a text CSV. Save it as CSV (UTF-8) or .xlsx.');
    }
    const content = buffer.toString('utf-8').replace(/^﻿/, '');
    const firstLine = content.split(/\r?\n/).find((l) => l.trim() !== '') || '';
    const delimiter = lowerName.endsWith('.tsv') ? '\t' : this.detectDelimiter(firstLine);

    let records: string[][];
    try {
      records = csvParse(content, {
        columns: false,
        skip_empty_lines: true,
        trim: true,
        delimiter,
        relax_column_count: true,
        relax_quotes: true,
      }) as string[][];
    } catch (e: any) {
      throw new BadRequestException(`Could not read the CSV file: ${e?.message || 'parse error'}`);
    }
    const nonEmpty = records.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
    if (nonEmpty.length === 0) return { headers: [], rows: [] };
    const headers = this.uniqueHeaders(nonEmpty[0]);
    const rows = nonEmpty.slice(1).map((r) => {
      const rec: Record<string, any> = {};
      headers.forEach((h, i) => (rec[h] = String(r[i] ?? '').trim()));
      return rec;
    });
    return { headers, rows };
  }

  private detectDelimiter(line: string): string {
    const candidates = [',', ';', '\t', '|'];
    let best = ',';
    let bestCount = 0;
    for (const d of candidates) {
      // Count delimiters outside double quotes.
      let count = 0;
      let inQuotes = false;
      for (const ch of line) {
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === d && !inQuotes) count++;
      }
      if (count > bestCount) {
        best = d;
        bestCount = count;
      }
    }
    return best;
  }

  /** Converts an ExcelJS cell value to a plain string. Dates become YYYY-MM-DD. */
  private cellToString(v: any): string {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) {
      // ExcelJS returns calendar dates as UTC midnight.
      return isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    }
    if (typeof v === 'object') {
      if ('result' in v) return this.cellToString(v.result); // formula
      if (Array.isArray(v.richText)) return v.richText.map((t: any) => t.text).join('');
      if ('text' in v) return this.cellToString(v.text); // hyperlink
      if ('error' in v) return ''; // #DIV/0!, #N/A ...
      return '';
    }
    if (typeof v === 'number') {
      // Avoid binary float noise like 1180.0000000000002
      return String(Math.round(v * 1e6) / 1e6);
    }
    return String(v).trim();
  }

  private async parseXlsx(buffer: Buffer): Promise<{ headers: string[]; rows: Record<string, any>[] }> {
    const workbook = new ExcelJS.Workbook();
    try {
      // @ts-ignore - Buffer typing mismatch in exceljs
      await workbook.xlsx.load(buffer);
    } catch {
      throw new BadRequestException('The file is not a valid .xlsx workbook. Open it in Excel and save it again as .xlsx or CSV.');
    }
    const worksheet = workbook.worksheets.find((ws) => ws.actualRowCount > 0) || workbook.worksheets[0];
    if (!worksheet) {
      throw new BadRequestException('Excel workbook has no sheets.');
    }

    const grid: string[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      const count = Math.max(row.cellCount, worksheet.columnCount);
      for (let c = 1; c <= count; c++) cells.push(this.cellToString(row.getCell(c).value));
      if (cells.some((x) => x !== '')) grid.push(cells);
    });
    if (grid.length === 0) return { headers: [], rows: [] };

    // Keep column positions: trailing blank header cells are dropped, inner
    // blank headers get a placeholder name so data does not shift left.
    const headerCells = grid[0];
    let last = headerCells.length - 1;
    while (last >= 0 && headerCells[last] === '') last--;
    const headers = this.uniqueHeaders(headerCells.slice(0, last + 1));
    const rows = grid.slice(1).map((cells) => {
      const rec: Record<string, any> = {};
      headers.forEach((h, i) => (rec[h] = cells[i] ?? ''));
      return rec;
    });
    return { headers, rows };
  }

  /**
   * Heuristic column auto-detection based on canonical aliases. Each header
   * is used for at most one field.
   */
  public autoDetectMapping(headers: string[]): ColumnMappingConfig {
    const mapping: ColumnMappingConfig = {};
    const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normalizedHeaders = headers.map((h) => ({ original: h, clean: clean(h) }));
    const used = new Set<string>();

    // Pass 1: exact alias matches for every field; pass 2: substring fallback.
    for (const pass of [1, 2]) {
      for (const canonical of CANONICAL_IMPORT_FIELDS) {
        if (mapping[canonical.key]) continue;
        const match = normalizedHeaders.find((nh) => {
          if (used.has(nh.original)) return false;
          if (canonical.key === 'partyName' && nh.clean.includes('gstin')) return false;
          return canonical.aliases.some((alias) => {
            const a = clean(alias);
            return pass === 1 ? nh.clean === a : a.length > 3 && nh.clean.includes(a);
          });
        });
        if (match) {
          mapping[canonical.key] = match.original;
          used.add(match.original);
        }
      }
    }
    return mapping;
  }
}

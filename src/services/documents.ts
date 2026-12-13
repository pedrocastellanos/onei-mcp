import ExcelJS from "exceljs";
import { parse as parseCsv } from "csv-parse/sync";
import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";

const MAX_SHEETS = 20;
const MAX_ROWS_PER_SHEET = 20_000;

export interface ParsedDocument {
  title: string;
  text: string;
  tables: Array<{ title?: string; headers: string[]; rows: string[][] }>;
}

function extractPipeTables(
  text: string,
): ParsedDocument["tables"] {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const tables: ParsedDocument["tables"] = [];

  for (let index = 0; index < lines.length; index++) {
    const headerLine = lines[index];
    if (!headerLine || !/^CUBA\/PROVINCIAS\s*\|/i.test(headerLine)) continue;

    const tableTitle = lines
      .slice(Math.max(0, index - 5), index)
      .reverse()
      .find((line) => /^\d+(?:\.\d+)+\s*[-–—]/.test(line));
    const headers = headerLine.split("|").map((cell) => cell.trim());
    const rows: string[][] = [];

    for (let rowIndex = index + 1; rowIndex < lines.length; rowIndex++) {
      const line = lines[rowIndex];
      if (!line || !line.includes("|") || /^--\s.+\s--$/.test(line)) break;

      const row = line.split("|").map((cell) => cell.trim());
      if (row.length !== headers.length) break;
      rows.push(row);
    }

    if (rows.length > 0) {
      tables.push({ ...(tableTitle ? { title: tableTitle } : {}), headers, rows });
    }
  }

  return tables;
}

function valueToText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "richText" in value) {
    return value.richText.map((item) => item.text).join("");
  }
  if (typeof value === "object" && "text" in value) return value.text;
  if (typeof value === "object" && "result" in value) {
    return valueToText(value.result);
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

function legacyCellToText(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (cell.v !== undefined && cell.v !== null) return String(cell.v);
  return cell.f ? `=${cell.f}` : "";
}

function decodeCsv(buffer: Buffer, contentType: string): string {
  const bytes = buffer.subarray(
    buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
      ? 3
      : buffer[0] === 0xff && buffer[1] === 0xfe
        ? 2
        : buffer[0] === 0xfe && buffer[1] === 0xff
          ? 2
          : 0,
  );

  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  }

  const declaredCharset = contentType.match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1];
  if (declaredCharset) {
    try {
      return new TextDecoder(declaredCharset, { fatal: true }).decode(bytes);
    } catch (error) {
      throw new Error(
        `No se pudo decodificar el CSV con la codificación "${declaredCharset}".`,
        { cause: error },
      );
    }
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function countCsvDelimiters(text: string, delimiter: string): number[] {
  const counts: number[] = [];
  let count = 0;
  let quoted = false;
  let hasContent = false;
  const sample = text.slice(0, 64_000);

  for (let index = 0; index < sample.length; index++) {
    const character = sample[index];

    if (character === '"') {
      if (quoted && sample[index + 1] === '"') {
        index++;
      } else {
        quoted = !quoted;
      }
      hasContent = true;
    } else if (!quoted && character === delimiter) {
      count++;
      hasContent = true;
    } else if (!quoted && (character === "\n" || character === "\r")) {
      if (hasContent) counts.push(count);
      count = 0;
      hasContent = false;
      if (character === "\r" && sample[index + 1] === "\n") index++;
    } else if (!/\s/.test(character ?? "")) {
      hasContent = true;
    }
  }

  if (hasContent && !quoted) counts.push(count);
  return counts.slice(0, 20);
}

function detectCsvDelimiter(text: string): string {
  const candidates = [",", ";", "\t", "|"];
  let selected = ",";
  let highestScore = 0;

  for (const delimiter of candidates) {
    const counts = countCsvDelimiters(text, delimiter);
    if (counts.length === 0) continue;

    const frequencies = new Map<number, number>();
    for (const count of counts) {
      if (count > 0) frequencies.set(count, (frequencies.get(count) ?? 0) + 1);
    }

    for (const [columns, frequency] of frequencies) {
      const score = (columns * frequency) / counts.length;
      if (score > highestScore) {
        highestScore = score;
        selected = delimiter;
      }
    }
  }

  return selected;
}

function parseCsvDocument(
  buffer: Buffer,
  title: string,
  contentType: string,
): ParsedDocument {
  const text = decodeCsv(buffer, contentType);
  const records = parseCsv(text, {
    bom: true,
    delimiter: detectCsvDelimiter(text),
    max_record_size: 128_000,
    relax_column_count: true,
    skip_empty_lines: true,
  });

  if (records.length === 0) {
    throw new Error(`El archivo CSV "${title}" no contiene filas con datos.`);
  }

  const selectedRecords = records.slice(0, MAX_ROWS_PER_SHEET);
  const [headers = [], ...rows] = selectedRecords;
  const tables = [{ headers, rows }];
  const wasTruncated = records.length > MAX_ROWS_PER_SHEET;
  const tableText = selectedRecords.map((row) => row.join("\t")).join("\n");

  return {
    title,
    text: `${tableText}${
      wasTruncated ? "\n[Extracción truncada por los límites de tamaño del documento.]" : ""
    }`,
    tables,
  };
}

async function parsePdf(buffer: Buffer, title: string): Promise<ParsedDocument> {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });

  try {
    const result = await parser.getText({
      first: 100,
      cellSeparator: " | ",
    });
    const tableResult = await parser.getTable({ first: 100 });
    const detectedTables = tableResult.mergedTables
      .map((rows) => ({
        headers: rows[0] ?? [],
        rows: rows.slice(1),
      }))
      .filter((table) => table.rows.length > 0);
    const tables = detectedTables.length > 0
      ? detectedTables
      : extractPipeTables(result.text);
    const text =
      result.text.trim() ||
      tables.flatMap((table) => [table.headers, ...table.rows])
        .map((row) => row.join(" | "))
        .join("\n");

    if (!text) {
      throw new Error(
        `El PDF "${title}" no contiene texto extraíble; puede ser un documento escaneado.`,
      );
    }

    const pageLimitNote = result.total > 100
      ? `\n[Extracción limitada a las primeras 100 páginas de ${result.total}.]`
      : "";

    return { title, text: `${text}${pageLimitNote}`, tables };
  } finally {
    await parser.destroy();
  }
}

async function parseSpreadsheet(
  buffer: Buffer,
  title: string,
): Promise<ParsedDocument> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);

  const tables: ParsedDocument["tables"] = [];
  const sections: string[] = [];
  let wasTruncated = workbook.worksheets.length > MAX_SHEETS;

  for (const worksheet of workbook.worksheets.slice(0, MAX_SHEETS)) {
    const rows: string[][] = [];

    worksheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= MAX_ROWS_PER_SHEET) {
        wasTruncated = true;
        return;
      }

      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
        values[columnNumber - 1] = valueToText(cell.value);
      });

      const normalized = values.map((value) => value ?? "");
      rows.push(normalized);
      sections.push(`${worksheet.name}\t${normalized.join("\t")}`);
    });

    if (rows.length > 0) {
      tables.push({
        title: worksheet.name,
        headers: rows[0] ?? [],
        rows: rows.slice(1),
      });
    }
  }

  if (tables.length === 0) {
    throw new Error(`El archivo Excel "${title}" no contiene filas con datos.`);
  }

  return {
    title,
    text: `${sections.join("\n")}${
      wasTruncated ? "\n[Extracción truncada por los límites de tamaño del documento.]" : ""
    }`,
    tables,
  };
}

function parseLegacySpreadsheet(buffer: Buffer, title: string): ParsedDocument {
  const workbook = XLSX.read(buffer, {
    cellDates: true,
    cellFormula: true,
    type: "buffer",
  });
  const tables: ParsedDocument["tables"] = [];
  const sections: string[] = [];
  let wasTruncated = workbook.SheetNames.length > MAX_SHEETS;

  for (const sheetName of workbook.SheetNames.slice(0, MAX_SHEETS)) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet?.["!ref"]) continue;

    const range = XLSX.utils.decode_range(worksheet["!ref"]);
    const lastRow = Math.min(range.e.r, range.s.r + MAX_ROWS_PER_SHEET - 1);
    if (range.e.r > lastRow) wasTruncated = true;

    const rows: string[][] = [];
    for (let rowIndex = range.s.r; rowIndex <= lastRow; rowIndex++) {
      const row = Array.from(
        { length: range.e.c - range.s.c + 1 },
        (_, columnOffset) => {
          const address = XLSX.utils.encode_cell({
            r: rowIndex,
            c: range.s.c + columnOffset,
          });
          return legacyCellToText(
            worksheet[address] as XLSX.CellObject | undefined,
          );
        },
      );

      if (row.some((cell) => cell !== "")) {
        rows.push(row);
        sections.push(`${sheetName}\t${row.join("\t")}`);
      }
    }

    if (rows.length > 0) {
      tables.push({
        title: sheetName,
        headers: rows[0] ?? [],
        rows: rows.slice(1),
      });
    }
  }

  if (tables.length === 0) {
    throw new Error(`El archivo Excel "${title}" no contiene filas con datos.`);
  }

  return {
    title,
    text: `${sections.join("\n")}${
      wasTruncated ? "\n[Extracción truncada por los límites de tamaño del documento.]" : ""
    }`,
    tables,
  };
}

export async function parseDocument(
  buffer: Buffer,
  url: URL,
  contentType: string,
  titleOverride?: string,
): Promise<ParsedDocument> {
  const filename = decodeURIComponent(url.pathname.split("/").pop() || "Documento ONEI");
  const title = titleOverride || filename;
  const pathname = url.pathname.toLowerCase();
  const type = contentType.toLowerCase();
  const titlePath = title.toLowerCase();
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isPdf =
    pathname.endsWith(".pdf") ||
    titlePath.endsWith(".pdf") ||
    type.includes("application/pdf") ||
    buffer.subarray(0, 5).toString("ascii") === "%PDF-";

  if (isPdf) {
    return parsePdf(buffer, title);
  }

  const isLegacyXls =
    pathname.endsWith(".xls") ||
    titlePath.endsWith(".xls") ||
    buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) ||
    (!isZip && type.includes("application/vnd.ms-excel"));
  if (isLegacyXls) {
    return parseLegacySpreadsheet(buffer, title);
  }

  if (
    pathname.endsWith(".csv") ||
    titlePath.endsWith(".csv") ||
    type.includes("text/csv") ||
    type.includes("application/csv")
  ) {
    return parseCsvDocument(buffer, title, contentType);
  }

  if (
    /\.(xlsx|xlsm)$/.test(pathname) ||
    /\.(xlsx|xlsm)$/.test(titlePath) ||
    type.includes("spreadsheetml") ||
    isZip
  ) {
    return parseSpreadsheet(buffer, title);
  }

  throw new Error(
    `Formato no compatible para "${url}": ${contentType || "tipo desconocido"}.`,
  );
}

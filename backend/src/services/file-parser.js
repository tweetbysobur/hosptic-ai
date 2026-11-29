process.env.TF_CPP_MIN_LOG_LEVEL = process.env.TF_CPP_MIN_LOG_LEVEL || "3";
const Papa = require("papaparse");
const ExcelJS = require("exceljs");
const { ColumnTable } = require("../utils/column-table");
const { badRequest, unprocessable } = require("../utils/AppError");

const MAX_ROWS = 100000;
const MAX_COLUMNS = 200;
const MAX_HEADER_LENGTH = 128;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
// An .xlsx is a zip archive. Its parts may expand to at most this much before parsing, so a small
// compressed file cannot exhaust memory (a "zip bomb"). Real workbooks within the row and column
// limits stay well below it.
const MAX_XLSX_EXPANDED_BYTES = 100 * 1024 * 1024;

/** Confirms the actual bytes match the claimed format. The file extension alone is not trusted. */
function detectFileType(buffer, originalName) {
  const ext = String(originalName || "").toLowerCase().split(".").pop();
  if (ext === "csv") {
    if (buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
      throw unprocessable("File named .csv contains binary archive data");
    }
    if (buffer.includes(0x00)) {
      throw unprocessable("CSV file contains binary data");
    }
    return "CSV";
  }
  if (ext === "xlsx") {
    if (!buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
      throw unprocessable("File named .xlsx is not a valid Excel workbook");
    }
    // Macro-enabled workbooks and embedded binaries are rejected.
    if (buffer.includes("vbaProject.bin") || buffer.includes("xl/embeddings/")) {
      throw unprocessable("Macro-enabled or embedded-object workbooks are not accepted");
    }
    return "XLSX";
  }
  throw badRequest("Unsupported file type. Upload a .csv or .xlsx file.");
}

function decodeUtf8(buffer) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    throw unprocessable("CSV files must be UTF-8 encoded");
  }
}

function cleanHeaders(rawHeaders) {
  const seen = new Map();
  return rawHeaders.map((raw, index) => {
    let name = String(raw ?? "").trim().slice(0, MAX_HEADER_LENGTH);
    if (!name) name = `column_${index + 1}`;
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
}

function cellToString(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "object") {
    if ("result" in value) return cellToString(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join("");
    if ("text" in value) return cellToString(value.text);
    if ("hyperlink" in value) return cellToString(value.text || value.hyperlink);
    return null;
  }
  return String(value);
}

function parseCsv(buffer) {
  const text = decodeUtf8(buffer);
  const result = Papa.parse(text, { header: false, skipEmptyLines: "greedy" });
  const matrix = result.data;
  if (matrix.length < 2) {
    throw unprocessable("The file must contain a header row and at least one data row");
  }
  const headers = cleanHeaders(matrix[0]);
  return buildTable(headers, matrix.slice(1));
}

/**
 * Inflates every part of the archive under one shared budget and rejects the file once the budget
 * is passed. Sizes are measured by decompressing, not read from the archive's headers, which an
 * attacker controls. Uses only Node's zlib.
 */
function assertXlsxExpansion(buffer, limit = MAX_XLSX_EXPANDED_BYTES) {
  const zlib = require("zlib");
  const tooBig = () => unprocessable("The Excel workbook expands to more data than Hosptic accepts");
  const unreadable = () => unprocessable("The Excel workbook could not be read");
  // End of central directory record, within the last 64 KB plus its own 22 bytes.
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw unreadable();
  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  let used = 0;
  for (let n = 0; n < entries; n += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw unreadable();
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    if (compressed === 0xffffffff || local === 0xffffffff) throw tooBig(); // zip64 is never needed here
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw unreadable();
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + compressed);
    if (method === 0) used += data.length;
    else if (method === 8) {
      try {
        used += zlib.inflateRawSync(data, { maxOutputLength: limit - used + 1 }).length;
      } catch (err) {
        if (err && err.code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
        throw unreadable();
      }
    } else throw unreadable();
    if (used > limit) throw tooBig();
    offset += 46 + nameLen + extraLen + commentLen;
  }
}

async function parseXlsx(buffer) {
  assertXlsxExpansion(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw unprocessable("The Excel workbook could not be read");
  }
  const sheet = workbook.worksheets.find((ws) => ws.rowCount > 1);
  if (!sheet) {
    throw unprocessable("The workbook must contain a header row and at least one data row");
  }
  const headerRow = sheet.getRow(1).values.slice(1);
  const headers = cleanHeaders(headerRow.map(cellToString));
  const rows = [];
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const values = sheet.getRow(r).values.slice(1);
    if (values.every((v) => v === null || v === undefined || v === "")) continue;
    rows.push(values.map(cellToString));
    if (rows.length > MAX_ROWS) break;
  }
  return buildTable(headers, rows);
}

function buildTable(headers, matrix) {
  if (headers.length === 0 || headers.length > MAX_COLUMNS) {
    throw unprocessable(`The file must contain between 1 and ${MAX_COLUMNS} columns`);
  }
  if (matrix.length === 0) {
    throw unprocessable("The file must contain at least one data row");
  }
  if (matrix.length > MAX_ROWS) {
    throw unprocessable(`The file exceeds the ${MAX_ROWS} row limit`);
  }
  let malformedRows = 0;
  const data = matrix.map((row) => {
    if (row.length !== headers.length) malformedRows += 1;
    return headers.map((_, i) => {
      const value = row[i];
      if (value === undefined || value === null) return null;
      return typeof value === "string" ? value.trim() : String(value);
    });
  });
  // Column store; columns are read by name for profiling and analysis.
  const df = new ColumnTable(data, { columns: headers });
  return { headers, df, rowCount: data.length, columnCount: headers.length, malformedRows };
}

/** Parses an uploaded or stored file. Used both at upload time and when analyses run. */
async function parseFile(buffer, fileType) {
  if (fileType === "CSV") return parseCsv(buffer);
  if (fileType === "XLSX") return parseXlsx(buffer);
  throw badRequest("Unsupported file type");
}

module.exports = { detectFileType, parseFile, assertXlsxExpansion, MAX_ROWS, MAX_COLUMNS, MAX_XLSX_EXPANDED_BYTES };

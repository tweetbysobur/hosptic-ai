// Stage 11: Excel workbooks are checked for decompression size before they are parsed.
const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const { parseFile, assertXlsxExpansion } = require("../../src/services/file-parser");

async function workbook(padBytes = 0) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Data");
  ws.addRow(["Ward", "Days"]);
  ws.addRow(["A", 3]);
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
  if (padBytes) {
    const xml = await zip.file("xl/worksheets/sheet1.xml").async("string");
    zip.file("xl/worksheets/sheet1.xml", xml.replace("<sheetData>", `<sheetData>${" ".repeat(padBytes)}`));
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

test("a normal workbook passes the expansion check and parses", async () => {
  const buf = await workbook();
  expect(() => assertXlsxExpansion(buf)).not.toThrow();
  const table = await parseFile(buf, "XLSX");
  expect(table.rowCount).toBe(1);
});

test("a workbook that expands past the limit is rejected before parsing", async () => {
  const buf = await workbook(3 * 1024 * 1024);
  expect(buf.length).toBeLessThan(64 * 1024);
  expect(() => assertXlsxExpansion(buf, 1024 * 1024)).toThrow(/expands to more data/);
  await expect(parseFile(await workbook(120 * 1024 * 1024), "XLSX")).rejects.toThrow(/expands to more data/);
});

test("a truncated or damaged archive is rejected as unreadable", async () => {
  const buf = await workbook();
  expect(() => assertXlsxExpansion(buf.subarray(0, buf.length - 30))).toThrow(/could not be read/);
});

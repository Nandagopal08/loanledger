import ExcelJS from 'exceljs';
import { ReportData } from './pdfService';

/** Excel export. Money columns are written as rupee numbers with an INR format, so they stay summable. */
export async function reportXlsx(r: ReportData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LoanLedger';
  wb.created = r.generatedAt;
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  ws.addRow([r.title]).font = { bold: true, size: 14, color: { argb: 'FF0B1F4B' } };
  ws.addRow([`${r.subtitle ? r.subtitle + ' | ' : ''}Generated ${r.generatedAt.toISOString()} by ${r.generatedBy}`]).font = { italic: true, color: { argb: 'FF64748B' } };
  ws.addRow([]);
  const head = ws.addRow(r.columns.map((c) => c.label));
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F4B' } };
  });
  const toCell = (v: unknown, type?: string) => {
    if (v === null || v === undefined) return '';
    if (type === 'money') return Number(v) / 100;
    if (type === 'datetime') return new Date(v as string);
    return v as ExcelJS.CellValue;
  };
  for (const row of r.rows) ws.addRow(r.columns.map((c) => toCell(row[c.key], c.type)));
  if (r.totals) {
    const t = ws.addRow(r.columns.map((c) => toCell(r.totals![c.key], c.type)));
    t.font = { bold: true };
  }
  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.max(12, c.label.length + 4, c.type === 'money' ? 16 : 0);
    if (c.type === 'money') col.numFmt = '"₹"#,##,##0.00';
    if (c.type === 'datetime') col.numFmt = 'dd-mmm-yyyy hh:mm';
  });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

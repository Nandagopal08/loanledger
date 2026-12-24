import PDFDocument from 'pdfkit';
import path from 'node:path';
import { formatINR, FREQUENCY_LABELS, Frequency } from '../engine';

const FONT_DIR = path.dirname(require.resolve('dejavu-fonts-ttf/package.json')) + '/ttf';
const FONT = path.join(FONT_DIR, 'DejaVuSans.ttf'); // has the ₹ glyph; Helvetica does not
const FONT_BOLD = path.join(FONT_DIR, 'DejaVuSans-Bold.ttf');

const NAVY = '#0B1F4B';
const BLUE = '#1D4ED8';
const GREY = '#64748B';
const LINE = '#E2E8F0';

export const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
};

function newDoc(layout: 'portrait' | 'landscape' = 'portrait') {
  const doc = new PDFDocument({ size: 'A4', layout, margin: 40, info: { Title: 'LoanLedger', Producer: 'LoanLedger' } });
  doc.registerFont('body', FONT);
  doc.registerFont('bold', FONT_BOLD);
  doc.font('body');
  return doc;
}

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** Vector logo: navy rounded tile with a rising ledger bar mark. */
function logo(doc: PDFKit.PDFDocument, x: number, y: number, size = 36) {
  doc.save();
  doc.roundedRect(x, y, size, size, size * 0.22).fill(NAVY);
  const bw = size * 0.14;
  const gap = size * 0.08;
  const base = y + size * 0.78;
  [0.28, 0.44, 0.6].forEach((h, i) => {
    doc.rect(x + size * 0.2 + i * (bw + gap), base - size * h, bw, size * h).fill(i === 2 ? '#38BDF8' : '#FFFFFF');
  });
  doc.restore();
}

function header(doc: PDFKit.PDFDocument, title: string, org: { name?: string | null; address?: string | null; phone?: string | null }) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  logo(doc, left, 36);
  doc.font('bold').fontSize(18).fillColor(NAVY).text(org.name || 'LoanLedger', left + 46, 38);
  doc.font('body').fontSize(8.5).fillColor(GREY).text([org.address, org.phone].filter(Boolean).join('  |  ') || 'Loan management', left + 46, 60);
  doc.font('bold').fontSize(13).fillColor(BLUE).text(title, left, 42, { width: right - left, align: 'right' });
  doc.moveTo(left, 84).lineTo(right, 84).lineWidth(1).strokeColor(LINE).stroke();
  doc.y = 96;
}

function kv(doc: PDFKit.PDFDocument, rows: Array<[string, string]>, x: number, y: number, width: number) {
  let cy = y;
  for (const [k, v] of rows) {
    doc.font('body').fontSize(9).fillColor(GREY).text(k, x, cy, { width: width * 0.45 });
    doc.font('bold').fontSize(9.5).fillColor('#0F172A');
    const h = doc.heightOfString(v || '-', { width: width * 0.55 });
    doc.text(v || '-', x + width * 0.45, cy, { width: width * 0.55 });
    cy += Math.max(17, h + 5);
  }
  return cy;
}

const fmtDateTime = (d: Date | string) =>
  new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDate = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
};

export interface ReceiptData {
  receiptNumber: string;
  issuedAt: Date;
  snapshot: Record<string, unknown> & {
    organisationName?: string | null;
    organisationAddress?: string | null;
    organisationPhone?: string | null;
  };
}

export async function receiptPdf(r: ReceiptData): Promise<Buffer> {
  const s = r.snapshot as Record<string, any>;
  const doc = newDoc();
  header(doc, 'PAYMENT RECEIPT', { name: s.organisationName, address: s.organisationAddress, phone: s.organisationPhone });
  const left = doc.page.margins.left;
  const width = doc.page.width - left * 2;

  doc.roundedRect(left, doc.y, width, 64, 8).fill('#EFF6FF');
  doc.font('body').fontSize(9).fillColor(GREY).text('Amount received', left + 16, doc.y + 12);
  doc.font('bold').fontSize(24).fillColor('#15803D').text(formatINR(s.amountReceived), left + 16, 120);
  doc.font('body').fontSize(9).fillColor(GREY).text(`Receipt No.`, left + width / 2, 108, { width: width / 2 - 16, align: 'right' });
  doc.font('bold').fontSize(12).fillColor(NAVY).text(r.receiptNumber, left + width / 2, 122, { width: width / 2 - 16, align: 'right' });
  doc.font('body').fontSize(9).fillColor(GREY).text(fmtDateTime(r.issuedAt), left + width / 2, 140, { width: width / 2 - 16, align: 'right' });

  const y0 = 182;
  const col = width / 2 - 10;
  doc.font('bold').fontSize(10.5).fillColor(BLUE).text('Borrower & loan', left, y0);
  const yLeft = kv(doc, [
    ['Borrower name', s.borrowerName],
    ['Borrower ID', s.borrowerCode],
    ['Mobile', s.borrowerMobile],
    ['Loan ID', s.loanCode],
    ['Principal amount', formatINR(s.principal)],
    ['EMI frequency', FREQUENCY_LABELS[s.frequency as Frequency] ?? s.frequency],
    ['Interest', `${s.interestType === 'FLAT' ? 'Flat' : 'Reducing'}, ${s.annualRatePercent}% p.a.`],
    ['EMI amount', formatINR(s.emiAmount)],
  ], left, y0 + 20, col);

  const x2 = left + col + 20;
  doc.font('bold').fontSize(10.5).fillColor(BLUE).text('Payment', x2, y0);
  const yRight = kv(doc, [
    ['Payment ID', s.paymentCode],
    ['Payment type', String(s.paymentType ?? '').replace('_', ' ').toLowerCase().replace(/^\w/, (c: string) => c.toUpperCase())],
    ['Payment method', METHOD_LABELS[s.paymentMethod] ?? s.paymentMethod],
    ['Transaction reference', s.transactionReference || '-'],
    ['Instalments covered', (s.instalmentsCovered ?? []).length ? `#${(s.instalmentsCovered as number[]).join(', #')}` : '-'],
    ['Towards principal', formatINR(s.principalComponent ?? 0)],
    ['Towards interest', formatINR(s.interestComponent ?? 0)],
    ['Towards late fee', formatINR(s.lateFeeComponent ?? 0)],
  ], x2, y0 + 20, col);

  const yb = Math.max(yLeft, yRight) + 18;
  doc.roundedRect(left, yb, width, 54, 8).lineWidth(1).strokeColor(LINE).stroke();
  doc.font('body').fontSize(9).fillColor(GREY).text('Previous outstanding', left + 16, yb + 12);
  doc.font('bold').fontSize(13).fillColor('#0F172A').text(formatINR(s.previousOutstanding), left + 16, yb + 27);
  doc.font('body').fontSize(9).fillColor(GREY).text('Current outstanding', left + width / 2, yb + 12);
  doc.font('bold').fontSize(13).fillColor(s.currentOutstanding === 0 ? '#15803D' : '#0F172A').text(
    s.currentOutstanding === 0 ? `${formatINR(0)}  (Loan closed)` : formatINR(s.currentOutstanding),
    left + width / 2,
    yb + 27,
  );

  const ys = yb + 110;
  doc.font('body').fontSize(9).fillColor(GREY).text('Received by', left, ys);
  doc.font('bold').fontSize(10.5).fillColor('#0F172A').text(s.staffName ?? '-', left, ys + 14);
  doc.moveTo(left + width - 180, ys + 30).lineTo(left + width, ys + 30).strokeColor('#94A3B8').stroke();
  doc.font('body').fontSize(9).fillColor(GREY).text('Authorised signature', left + width - 180, ys + 36, { width: 180, align: 'center' });

  doc.font('body').fontSize(7.5).fillColor(GREY).text(
    'This is a computer-generated receipt. Amounts in Indian Rupees. Please keep it for your records.',
    left,
    doc.page.height - 70,
    { width, align: 'center' },
  );
  return toBuffer(doc);
}

export interface TableColumn {
  key: string;
  label: string;
  type?: 'money' | 'number' | 'date' | 'datetime' | 'text' | 'percent';
  width?: number;
}

function cell(v: unknown, type: TableColumn['type']): string {
  if (v === null || v === undefined || v === '') return '-';
  switch (type) {
    case 'money':
      return formatINR(Number(v));
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(String(v)) : String(v);
    case 'datetime':
      return fmtDateTime(v as Date);
    case 'percent':
      return `${v}%`;
    default:
      return String(v);
  }
}

function table(doc: PDFKit.PDFDocument, columns: TableColumn[], rows: Array<Record<string, unknown>>, totals?: Record<string, unknown>) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left * 2;
  const weights = columns.map((c) => c.width ?? (c.type === 'money' ? 1.2 : 1));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / wsum) * width);
  const rowH = 18;
  const drawHead = () => {
    const top = doc.y;
    doc.rect(left, top, width, rowH + 2).fill(NAVY);
    let x = left;
    columns.forEach((c, i) => {
      doc.font('bold').fontSize(7.5).fillColor('#FFFFFF').text(c.label, x + 4, top + 6, { width: widths[i] - 8, height: 10, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left', ellipsis: true });
      x += widths[i];
    });
    doc.y = top + rowH + 2;
  };
  drawHead();
  const draw = (r: Record<string, unknown>, bold: boolean, idx: number) => {
    if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      drawHead();
    }
    const top = doc.y;
    if (idx % 2 === 1 || bold) doc.rect(left, top, width, rowH).fill(bold ? '#E0E7FF' : '#F8FAFC');
    let x = left;
    columns.forEach((c, i) => {
      doc.font(bold ? 'bold' : 'body').fontSize(7.5).fillColor('#0F172A').text(cell(r[c.key], c.type), x + 4, top + 5, { width: widths[i] - 8, height: 10, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left', ellipsis: true });
      x += widths[i];
    });
    doc.y = top + rowH;
  };
  rows.forEach((r, i) => draw(r, false, i));
  if (totals) draw(totals, true, 0);
  if (rows.length === 0) {
    doc.font('body').fontSize(9).fillColor(GREY).text('No records for the selected filters.', left, doc.y + 8);
  }
}

export interface ReportData {
  title: string;
  subtitle?: string;
  columns: TableColumn[];
  rows: Array<Record<string, unknown>>;
  totals?: Record<string, unknown>;
  generatedAt: Date;
  generatedBy: string;
}

export async function reportPdf(r: ReportData, org: { name?: string | null; address?: string | null; phone?: string | null }): Promise<Buffer> {
  const doc = newDoc(r.columns.length > 7 ? 'landscape' : 'portrait');
  header(doc, r.title.toUpperCase(), org);
  doc.font('body').fontSize(8.5).fillColor(GREY).text(`${r.subtitle ? r.subtitle + '   |   ' : ''}Generated ${fmtDateTime(r.generatedAt)} by ${r.generatedBy}   |   ${r.rows.length} rows`, doc.page.margins.left, doc.y);
  doc.y += 12;
  table(doc, r.columns, r.rows, r.totals);
  return toBuffer(doc);
}

export async function statementPdf(
  org: { name?: string | null; address?: string | null; phone?: string | null },
  loan: Record<string, any>,
  borrower: Record<string, any>,
  instalments: Array<Record<string, any>>,
  payments: Array<Record<string, any>>,
): Promise<Buffer> {
  const doc = newDoc('landscape');
  header(doc, `LOAN STATEMENT  ${loan.loanId}`, org);
  const left = doc.page.margins.left;
  const width = doc.page.width - left * 2;
  const col = width / 3 - 10;
  const y = doc.y;
  kv(doc, [
    ['Borrower', `${borrower.fullName} (${borrower.borrowerId})`],
    ['Mobile', borrower.mobile],
    ['Status', loan.status],
    ['Start date', fmtDate(loan.startDate)],
  ], left, y, col);
  kv(doc, [
    ['Principal', formatINR(loan.principal)],
    ['Interest', `${loan.interestType === 'FLAT' ? 'Flat' : 'Reducing'} @ ${loan.annualRatePercent}% p.a.`],
    ['Frequency', FREQUENCY_LABELS[loan.frequency as Frequency]],
    ['EMI', formatINR(loan.emiAmount)],
  ], left + col + 15, y, col);
  kv(doc, [
    ['Total repayment', formatINR(loan.totalRepayment)],
    ['Total paid', formatINR(loan.totalPaid ?? 0)],
    ['Outstanding', formatINR(loan.outstandingTotal ?? 0)],
    ['Maturity', fmtDate(loan.maturityDate)],
  ], left + 2 * (col + 15), y, col);
  doc.y = y + 4 * 17 + 10;
  doc.font('bold').fontSize(10.5).fillColor(BLUE).text('Repayment schedule', left, doc.y);
  doc.y += 4;
  table(
    doc,
    [
      { key: 'number', label: '#', type: 'number', width: 0.4 },
      { key: 'dueDate', label: 'Due date', type: 'date' },
      { key: 'principalDue', label: 'Principal', type: 'money' },
      { key: 'interestDue', label: 'Interest', type: 'money' },
      { key: 'lateFeeDue', label: 'Late fee', type: 'money' },
      { key: 'emiAmount', label: 'EMI', type: 'money' },
      { key: 'amountPaid', label: 'Paid', type: 'money' },
      { key: 'remaining', label: 'Remaining', type: 'money' },
      { key: 'status', label: 'Status' },
    ],
    instalments,
  );
  doc.y += 14;
  if (doc.y > doc.page.height - 120) {
    doc.addPage();
    doc.y = doc.page.margins.top;
  }
  doc.font('bold').fontSize(10.5).fillColor(BLUE).text('Payments', left, doc.y);
  doc.y += 4;
  table(
    doc,
    [
      { key: 'paidAt', label: 'Date', type: 'datetime', width: 1.4 },
      { key: 'paymentId', label: 'Payment ID' },
      { key: 'receiptNumber', label: 'Receipt' },
      { key: 'type', label: 'Type' },
      { key: 'method', label: 'Method' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'currentOutstanding', label: 'Balance after', type: 'money' },
    ],
    payments,
  );
  return toBuffer(doc);
}

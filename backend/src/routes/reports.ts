import { Router } from 'express';
import { z } from 'zod';
import { parse, isoDate, idSchema } from '../utils/validate';
import { runReport, REPORT_TYPES, ReportType, overdueList } from '../services/reportService';
import { reportPdf } from '../services/pdfService';
import { reportXlsx } from '../services/excelService';
import { getSettings } from '../services/settingsService';
import { audit } from '../services/auditService';
import { forbidden } from '../utils/errors';
import { isAdmin } from '../middleware/auth';
import { FREQUENCIES } from '../engine';
import { LOAN_STATUSES, PAYMENT_METHODS } from '../db/schema';

const router = Router();

const filters = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  staffId: idSchema.optional(),
  borrowerId: idSchema.optional(),
  frequency: z.enum(FREQUENCIES).optional(),
  status: z.enum([...LOAN_STATUSES, 'INACTIVE']).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  format: z.enum(['json', 'pdf', 'xlsx']).default('json'),
});

// Staff may run only collection reports about their own work.
const STAFF_ALLOWED: ReportType[] = ['daily-collection', 'weekly-collection', 'monthly-collection', 'yearly-collection', 'transactions', 'overdue', 'staff-collection'];

router.get('/', (req, res) => {
  const types = Object.entries(REPORT_TYPES)
    .filter(([k]) => isAdmin(req) || STAFF_ALLOWED.includes(k as ReportType))
    .map(([key, title]) => ({ key, title }));
  res.json({ types });
});

router.get('/overdue-list', async (req, res) => {
  const q = parse(
    z.object({ staffId: idSchema.optional(), borrowerId: idSchema.optional(), bucket: z.enum(['1-7', '8-15', '16-30', '30+']).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(20) }),
    req.query,
  );
  res.json(await overdueList(req, q));
});

router.get('/:type', async (req, res) => {
  const type = z.enum(Object.keys(REPORT_TYPES) as [ReportType, ...ReportType[]]).parse(req.params.type);
  if (!isAdmin(req) && !STAFF_ALLOWED.includes(type)) throw forbidden('This report is available to admins only');
  const { format, ...f } = parse(filters, req.query);
  const report = await runReport(req, type, f);
  if (format === 'json') {
    res.json(report);
    return;
  }
  const settings = await getSettings();
  await audit(req, { action: 'REPORT_EXPORTED', entityType: 'Report', entityCode: type, summary: `${report.title} as ${format.toUpperCase()} (${report.rows.length} rows)` });
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${type}-${stamp}.pdf"`);
    res.send(await reportPdf(report, settings.organisation));
  } else {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${type}-${stamp}.xlsx"`);
    res.send(await reportXlsx(report));
  }
});

export default router;

import { Router } from 'express';
import { z } from 'zod';
import { parse, rupees } from '../utils/validate';
import { requireAdmin } from '../middleware/auth';
import { eq } from 'drizzle-orm';
import { db } from '../db/client';
import { appSettings } from '../db/schema';
import { getSettings } from '../services/settingsService';
import { audit, diff } from '../services/auditService';
import { DAY_COUNT_CONVENTIONS } from '../engine';

const router = Router();

router.get('/', async (_req, res) => {
  res.json({ settings: await getSettings() });
});

const schema = z.object({
  organisation: z.object({ name: z.string().trim().min(2).max(100), address: z.string().trim().max(300), phone: z.string().trim().max(30) }).partial().optional(),
  calculation: z.object({ defaultDayCount: z.enum(DAY_COUNT_CONVENTIONS), roundingUnit: z.union([z.literal(1), z.literal(100)]) }).partial().optional(),
  lateFee: z
    .object({
      enabled: z.boolean(),
      type: z.enum(['FIXED', 'PER_DAY', 'PERCENT_OF_DUE']),
      /** rupees for FIXED/PER_DAY; percent for PERCENT_OF_DUE */
      value: z.union([z.number(), z.string()]),
      graceDays: z.coerce.number().int().min(0).max(90),
      maxPerInstalment: rupees,
    })
    .partial()
    .optional(),
  loans: z.object({ staffCanCreateByDefault: z.boolean(), allowEarlySettlement: z.boolean() }).partial().optional(),
  reminders: z.object({ enabled: z.boolean(), daysBefore: z.coerce.number().int().min(0).max(7) }).partial().optional(),
});

router.put('/', requireAdmin, async (req, res) => {
  const body = parse(schema, req.body);
  const before = await getSettings();
  const next = {
    organisation: { ...before.organisation, ...body.organisation },
    calculation: { ...before.calculation, ...body.calculation },
    loans: { ...before.loans, ...body.loans },
    reminders: { ...before.reminders, ...body.reminders },
    lateFee: { ...before.lateFee },
  };
  if (body.lateFee) {
    const { value, ...lf } = body.lateFee;
    Object.assign(next.lateFee, lf);
    if (value !== undefined) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) throw new RangeError('Late fee value must be a positive number');
      // stored as paise for FIXED/PER_DAY, as percent for PERCENT_OF_DUE
      next.lateFee.value = next.lateFee.type === 'PERCENT_OF_DUE' ? n : Math.round(n * 100);
    }
  }
  await db.update(appSettings).set({ ...next, updatedBy: req.user!._id, updatedAt: new Date() }).where(eq(appSettings._id, before._id));
  const s = await getSettings();
  await audit(req, { action: 'SETTINGS_UPDATED', entityType: 'AppSetting', entityId: s._id, ...diff(before as never, s as never) });
  res.json({ settings: s });
});

export default router;

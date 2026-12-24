import { z, ZodType } from 'zod';
import { badRequest } from './errors';
import { isValidISODate, rupeesToPaise } from '../engine';

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest(
      'Validation failed',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

/** Record id (UUID). */
export const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid id');
export const isoDate = z.string().refine(isValidISODate, 'Expected a valid date (YYYY-MM-DD)');

/**
 * Money arrives from clients in rupees (number or string, max 2 decimals) and
 * is converted to integer paise exactly - never via floating-point multiply.
 */
export const rupees = z
  .union([z.number(), z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Expected an amount with at most 2 decimals')])
  .transform((v, ctx) => {
    try {
      const p = rupeesToPaise(v);
      if (p < 0) throw new Error('negative');
      return p;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid amount (max 2 decimal places, not negative)' });
      return z.NEVER;
    }
  });

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

export function paged<T>(items: T[], total: number, page: number, limit: number) {
  return { items, page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) };
}

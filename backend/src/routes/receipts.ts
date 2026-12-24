import { Router, Request } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, sql, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { receipts, loans, isUuid, likeTerm, countAll } from '../db/repo';
import { parse, pagination, paged } from '../utils/validate';
import { isAdmin } from '../middleware/auth';
import { receiptPdf } from '../services/pdfService';
import { notFound } from '../utils/errors';

const router = Router();

/** Staff see receipts they issued or for loans assigned to them. */
function scope(req: Request): SQL | undefined {
  if (isAdmin(req)) return undefined;
  const mine = db.select({ id: loans._id }).from(loans).where(eq(loans.assignedStaff, req.user!._id));
  return or(eq(receipts.issuedBy, req.user!._id), inArray(receipts.loan, mine));
}

router.get('/', async (req, res) => {
  const q = parse(pagination.extend({ search: z.string().trim().max(100).optional(), loanId: z.string().optional() }), req.query);
  const conds: Array<SQL | undefined> = [scope(req)];
  if (q.loanId && isUuid(q.loanId)) conds.push(eq(receipts.loan, q.loanId));
  if (q.search) {
    const p = likeTerm(q.search);
    conds.push(
      or(
        ilike(receipts.receiptNumber, p),
        sql`${receipts.snapshot}->>'borrowerName' ilike ${p}`,
        sql`${receipts.snapshot}->>'loanCode' ilike ${p}`,
        sql`${receipts.snapshot}->>'borrowerCode' ilike ${p}`,
      ),
    );
  }
  const where = and(...conds);
  const [items, [{ n }]] = await Promise.all([
    db.select().from(receipts).where(where).orderBy(desc(receipts.issuedAt)).limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ n: countAll }).from(receipts).where(where),
  ]);
  res.json(paged(items, n, q.page, q.limit));
});

async function findReceipt(req: Request) {
  const id = String(req.params.id);
  const [r] = await db
    .select()
    .from(receipts)
    .where(and(isUuid(id) ? eq(receipts._id, id) : eq(receipts.receiptNumber, id), scope(req)));
  if (!r) throw notFound('Receipt');
  return r;
}

router.get('/:id', async (req, res) => {
  res.json({ receipt: await findReceipt(req) });
});

router.get('/:id/pdf', async (req, res) => {
  const r = await findReceipt(req);
  const pdf = await receiptPdf(r as never);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${r.receiptNumber}.pdf"`);
  res.send(pdf);
});

export default router;

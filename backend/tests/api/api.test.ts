import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { eq, gt } from 'drizzle-orm';
import { app, startDb, stopDb, resetDb, makeUser, auth, dbq } from './setup';
import { instalments, payments, auditLogs } from '../../src/db/schema';
import { addDays, addMonthsAnchored } from '../../src/engine';
import { today } from '../../src/utils/dates';

const api = '/api/v1';
let admin: { token: string; user: any };
let staff: { token: string; user: any };
let otherStaff: { token: string; user: any };

beforeAll(startDb);
afterAll(stopDb);

beforeEach(async () => {
  await resetDb();
  admin = await makeUser('ADMIN', 'admin@test.in');
  staff = await makeUser('STAFF', 'staff@test.in', true);
  otherStaff = await makeUser('STAFF', 'other@test.in');
});

async function createBorrower(token = admin.token, extra: Record<string, unknown> = {}) {
  const res = await request(app)
    .post(`${api}/borrowers`)
    .set(auth(token))
    .send({ fullName: 'Ravi Kumar', mobile: `9${Math.floor(100000000 + Math.random() * 899999999)}`, city: 'Chennai', assignedStaff: staff.user._id, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.borrower;
}

/** Flat monthly loan of ₹12,000 @ 12% for 12 months -> EMI ₹1,120 (₹1,000 + ₹120). */
async function activeLoan(startDate = addMonthsAnchored(today(), -2)) {
  const b = await createBorrower();
  const created = await request(app)
    .post(`${api}/loans`)
    .set(auth(admin.token))
    .send({ borrowerId: b._id, principal: '12000', annualRatePercent: 12, interestType: 'FLAT', frequency: 'MONTHLY', duration: 12, durationUnit: 'MONTHS', startDate, assignedStaff: staff.user._id });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.loan._id;
  expect((await request(app).post(`${api}/loans/${id}/approve`).set(auth(admin.token))).status).toBe(200);
  const d = await request(app).post(`${api}/loans/${id}/disburse`).set(auth(admin.token)).send({ disbursementDate: startDate });
  expect(d.status, JSON.stringify(d.body)).toBe(200);
  return { borrower: b, loanId: id as string, loanCode: created.body.loan.loanId as string };
}

const pay = (token: string, body: Record<string, unknown>) =>
  request(app).post(`${api}/payments`).set(auth(token)).send({ method: 'CASH', idempotencyKey: crypto.randomUUID(), ...body });

describe('apk download', () => {
  it('reports when no APK is published', async () => {
    const r = await request(app).get('/download/android');
    expect([200, 404]).toContain(r.status);
    if (r.status === 200) expect(r.headers['content-type']).toBe('application/vnd.android.package-archive');
  });
});

describe('auth & sessions', () => {
  it('rejects bad credentials without revealing which part was wrong', async () => {
    const a = await request(app).post(`${api}/auth/login`).send({ email: 'admin@test.in', password: 'wrong' });
    const b = await request(app).post(`${api}/auth/login`).send({ email: 'nobody@test.in', password: 'wrong' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('never returns password hashes', async () => {
    const me = await request(app).get(`${api}/auth/me`).set(auth(admin.token));
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    const list = await request(app).get(`${api}/staff`).set(auth(admin.token));
    expect(JSON.stringify(list.body)).not.toMatch(/passwordHash/);
  });

  it('logout invalidates the token server-side', async () => {
    expect((await request(app).post(`${api}/auth/logout`).set(auth(staff.token))).status).toBe(200);
    expect((await request(app).get(`${api}/auth/me`).set(auth(staff.token))).status).toBe(401);
  });

  it('requires a token for protected routes', async () => {
    expect((await request(app).get(`${api}/dashboard`)).status).toBe(401);
    expect((await request(app).get(`${api}/dashboard`).set({ Authorization: 'Bearer junk' })).status).toBe(401);
  });

  it('deactivating staff ends their sessions', async () => {
    const r = await request(app).patch(`${api}/staff/${otherStaff.user._id}`).set(auth(admin.token)).send({ active: false });
    expect(r.status).toBe(200);
    expect((await request(app).get(`${api}/auth/me`).set(auth(otherStaff.token))).status).toBe(401);
  });

  it('public register only works for the very first admin', async () => {
    const r = await request(app).post(`${api}/auth/register`).send({ name: 'Eve', email: 'eve@test.in', password: 'Passw0rd1' });
    expect(r.status).toBe(401);
  });
});

describe('permissions', () => {
  it('staff cannot reach admin-only endpoints', async () => {
    expect((await request(app).get(`${api}/staff`).set(auth(staff.token))).status).toBe(403);
    expect((await request(app).post(`${api}/staff`).set(auth(staff.token)).send({})).status).toBe(403);
    expect((await request(app).get(`${api}/audit-logs`).set(auth(staff.token))).status).toBe(403);
    expect((await request(app).put(`${api}/settings`).set(auth(staff.token)).send({})).status).toBe(403);
    expect((await request(app).get(`${api}/reports/disbursements`).set(auth(staff.token))).status).toBe(403);
  });

  it('admin can do all of the above', async () => {
    expect((await request(app).get(`${api}/staff`).set(auth(admin.token))).status).toBe(200);
    expect((await request(app).get(`${api}/audit-logs`).set(auth(admin.token))).status).toBe(200);
    expect((await request(app).get(`${api}/reports/disbursements`).set(auth(admin.token))).status).toBe(200);
  });

  it('staff only see borrowers and loans assigned to them', async () => {
    const { loanId } = await activeLoan();
    const mine = await request(app).get(`${api}/borrowers`).set(auth(staff.token));
    expect(mine.body.total).toBe(1);
    const theirs = await request(app).get(`${api}/borrowers`).set(auth(otherStaff.token));
    expect(theirs.body.total).toBe(0);
    expect((await request(app).get(`${api}/loans/${loanId}`).set(auth(otherStaff.token))).status).toBe(403);
    expect((await pay(otherStaff.token, { loanId, amount: 100 })).status).toBe(403);
  });

  it('reassigning a borrower moves their open loans to the new staff member', async () => {
    const { borrower, loanId } = await activeLoan();
    const r = await request(app).patch(`${api}/borrowers/${borrower._id}`).set(auth(admin.token)).send({ assignedStaff: otherStaff.user._id });
    expect(r.status).toBe(200);
    expect((await request(app).get(`${api}/loans/${loanId}`).set(auth(otherStaff.token))).status).toBe(200);
    expect((await request(app).get(`${api}/loans/${loanId}`).set(auth(staff.token))).status).toBe(403);
    expect((await dbq.instalments(loanId, eq(instalments.assignedStaff, otherStaff.user._id))).length).toBe(12);
    expect((await request(app).patch(`${api}/borrowers/${borrower._id}`).set(auth(otherStaff.token)).send({ assignedStaff: staff.user._id })).status).toBe(400);
  });

  it('staff without the create-loan permission cannot create loans', async () => {
    const b = await createBorrower(admin.token, { assignedStaff: otherStaff.user._id });
    const r = await request(app).post(`${api}/loans`).set(auth(otherStaff.token)).send({ borrowerId: b._id, principal: 1000, annualRatePercent: 10, interestType: 'FLAT', frequency: 'DAILY', duration: 10, durationUnit: 'DAYS', startDate: today() });
    expect(r.status).toBe(403);
  });

  it('staff cannot approve loans', async () => {
    const b = await createBorrower();
    const r = await request(app).post(`${api}/loans`).set(auth(staff.token)).send({ borrowerId: b._id, principal: 1000, annualRatePercent: 10, interestType: 'FLAT', frequency: 'DAILY', duration: 10, durationUnit: 'DAYS', startDate: today() });
    expect(r.status).toBe(201);
    expect(r.body.loan.assignedStaff).toBe(staff.user._id);
    expect((await request(app).post(`${api}/loans/${r.body.loan._id}/approve`).set(auth(staff.token))).status).toBe(403);
  });
});

describe('validation', () => {
  it('rejects invalid borrower input with field details', async () => {
    const r = await request(app).post(`${api}/borrowers`).set(auth(admin.token)).send({ fullName: 'A', mobile: '12345', pincode: '12' });
    expect(r.status).toBe(400);
    const paths = r.body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['fullName', 'mobile', 'pincode']));
  });

  it('stores only the last 4 characters of identity documents', async () => {
    const b = await createBorrower(admin.token, { idDocument: { type: 'AADHAAR', number: '1234 5678 9012' } });
    expect(b.idDocument).toEqual({ docType: 'AADHAAR', last4: '9012' });
    expect(JSON.stringify(b)).not.toContain('5678');
  });

  it('rejects money with more than 2 decimals and bad dates', async () => {
    const r = await request(app).post(`${api}/loans/calculate`).set(auth(staff.token)).send({ principal: '100.123', annualRatePercent: 12, interestType: 'FLAT', frequency: 'MONTHLY', duration: 12, durationUnit: 'MONTHS', startDate: '2026-02-30' });
    expect(r.status).toBe(400);
    const paths = r.body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['principal', 'startDate']));
  });

  it('rejects malformed ids and JSON', async () => {
    expect((await request(app).get(`${api}/borrowers/not-an-id`).set(auth(admin.token))).status).toBe(400);
    const r = await request(app).post(`${api}/borrowers`).set(auth(admin.token)).set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
  });
});

describe('EMI calculator API', () => {
  it('calculates on the server with the textbook EMI', async () => {
    const r = await request(app).post(`${api}/loans/calculate`).set(auth(staff.token)).send({ principal: 100000, annualRatePercent: 12, interestType: 'REDUCING', frequency: 'MONTHLY', duration: 12, durationUnit: 'MONTHS', startDate: '2026-01-01' });
    expect(r.status).toBe(200);
    expect(r.body.emi).toBe(888488);
    expect(r.body.schedule).toHaveLength(12);
  });
});

describe('loan lifecycle', () => {
  it('generates the schedule on approval and edits are audited', async () => {
    const b = await createBorrower();
    const c = await request(app).post(`${api}/loans`).set(auth(admin.token)).send({ borrowerId: b._id, principal: 12000, annualRatePercent: 12, interestType: 'FLAT', frequency: 'MONTHLY', duration: 12, durationUnit: 'MONTHS', startDate: today() });
    const id = c.body.loan._id;
    expect((await dbq.instalments(id)).length).toBe(0);
    const e = await request(app).patch(`${api}/loans/${id}`).set(auth(admin.token)).send({ annualRatePercent: 18 });
    expect(e.status).toBe(200);
    expect(e.body.loan.totalInterest).toBe(216000);
    const hist = await request(app).get(`${api}/loans/${id}/history`).set(auth(admin.token));
    expect(hist.body.items.find((h: any) => h.action === 'LOAN_UPDATED').after.annualRatePercent).toBe(18);
    await request(app).post(`${api}/loans/${id}/approve`).set(auth(admin.token));
    expect((await dbq.instalments(id)).length).toBe(12);
    const locked = await request(app).patch(`${api}/loans/${id}`).set(auth(admin.token)).send({ annualRatePercent: 20 });
    expect(locked.status).toBe(409);
  });

  it('payments are refused before disbursement', async () => {
    const b = await createBorrower();
    const c = await request(app).post(`${api}/loans`).set(auth(admin.token)).send({ borrowerId: b._id, principal: 12000, annualRatePercent: 12, interestType: 'FLAT', frequency: 'MONTHLY', duration: 12, durationUnit: 'MONTHS', startDate: today() });
    await request(app).post(`${api}/loans/${c.body.loan._id}/approve`).set(auth(admin.token));
    expect((await pay(admin.token, { loanId: c.body.loan._id, amount: 100 })).status).toBe(409);
  });

  it('marks overdue instalments and loan status', async () => {
    const { loanId } = await activeLoan();
    const loan = await dbq.loan(loanId);
    expect(loan!.status).toBe('OVERDUE'); // started 2 months ago, nothing paid
    expect(loan!.overdueAmount).toBeGreaterThanOrEqual(112000);
    const list = await request(app).get(`${api}/reports/overdue-list`).set(auth(staff.token));
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].overdueDays).toBeGreaterThan(0);
  });
});

describe('payments', () => {
  it('records a regular payment atomically with receipt, balances and audit', async () => {
    const { loanId } = await activeLoan();
    const r = await pay(staff.token, { loanId, amount: '1120' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = r.body.payment;
    expect(p.amount).toBe(112000);
    expect(p.previousOutstanding).toBe(1344000);
    expect(p.currentOutstanding).toBe(1344000 - 112000);
    expect(p.receipt.receiptNumber).toMatch(/^RCP-\d{4}-\d{6}$/);
    expect(p.interestComponent).toBe(12000);
    const first = await dbq.instalment(loanId, 1);
    expect(first!.status).toBe('PAID');
    const loan = await dbq.loan(loanId);
    expect(loan!.outstandingTotal).toBe(1344000 - 112000);
    expect(loan!.outstandingPrincipal).toBe(1100000);
    expect(await dbq.count(auditLogs, eq(auditLogs.action, 'PAYMENT_COLLECTED'))).toBe(1);
    const pdf = await request(app).get(`${api}/receipts/${p.receipt._id}/pdf`).set(auth(staff.token));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('partial payment leaves the instalment partly paid', async () => {
    const { loanId } = await activeLoan(addDays(today(), -10));
    const r = await pay(staff.token, { loanId, amount: 500 });
    expect(r.body.payment.type).toBe('PARTIAL');
    const first = await dbq.instalment(loanId, 1);
    expect(first!.status).toBe('PARTIALLY_PAID');
    expect(first!.amountPaid).toBe(50000);
    expect(first!.remaining).toBe(62000);
  });

  it('advance payment covers future instalments', async () => {
    const { loanId } = await activeLoan(addDays(today(), -10));
    const r = await pay(staff.token, { loanId, amount: 3360 });
    expect(r.body.payment.type).toBe('ADVANCE');
    expect(r.body.payment.allocations.map((a: any) => a.number)).toEqual([1, 2, 3]);
    const statuses = (await dbq.instalments(loanId)).map((i) => i.status);
    expect(statuses.slice(0, 4)).toEqual(['PAID', 'PAID', 'PAID', 'PENDING']);
  });

  it('rejects overpayment', async () => {
    const { loanId } = await activeLoan();
    const r = await pay(staff.token, { loanId, amount: 13441 });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('OVERPAYMENT');
    expect(await dbq.count(payments)).toBe(0);
  });

  it('requires a reference for UPI', async () => {
    const { loanId } = await activeLoan();
    expect((await pay(staff.token, { loanId, amount: 100, method: 'UPI' })).status).toBe(400);
    expect((await pay(staff.token, { loanId, amount: 100, method: 'UPI', reference: 'UTR123' })).status).toBe(201);
  });

  it('prevents duplicate submissions (same key, concurrent, and accidental repeats)', async () => {
    const { loanId } = await activeLoan();
    const key = crypto.randomUUID();
    const [a, b] = await Promise.all([pay(staff.token, { loanId, amount: 1120, idempotencyKey: key }), pay(staff.token, { loanId, amount: 1120, idempotencyKey: key })]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.payment.paymentId).toBe(b.body.payment.paymentId);
    expect(await dbq.count(payments)).toBe(1);
    const again = await pay(staff.token, { loanId, amount: 1120, idempotencyKey: key });
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    // a new key with the same amount within 2 minutes needs explicit confirmation
    const repeat = await pay(staff.token, { loanId, amount: 1120 });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.details.code).toBe('POSSIBLE_DUPLICATE');
    const confirmed = await pay(staff.token, { loanId, amount: 1120, confirmDuplicate: true });
    expect(confirmed.status).toBe(201);
    expect(await dbq.count(payments)).toBe(2);
    const loan = await dbq.loan(loanId);
    expect(loan!.totalPaid).toBe(224000);
  });

  it('early closure settles the loan and waives future interest', async () => {
    const { loanId } = await activeLoan(addDays(today(), -10));
    const q = await request(app).get(`${api}/loans/${loanId}/settlement-quote`).set(auth(staff.token));
    expect(q.status).toBe(200);
    expect(q.body.principal).toBe(1200000);
    expect(q.body.amount).toBeLessThan(1344000);
    const wrong = await pay(staff.token, { loanId, amount: (q.body.amount + 100) / 100, mode: 'SETTLEMENT' });
    expect(wrong.status).toBe(409);
    const r = await pay(staff.token, { loanId, amount: q.body.amount / 100, mode: 'SETTLEMENT' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.payment.type).toBe('FULL_SETTLEMENT');
    expect(r.body.payment.currentOutstanding).toBe(0);
    const loan = await dbq.loan(loanId);
    expect(loan!.status).toBe('COMPLETED');
    expect(loan!.closureType).toBe('EARLY_SETTLEMENT');
    expect(loan!.interestWaived).toBe(1344000 - 1200000 - q.body.interest);
    expect((await pay(staff.token, { loanId, amount: 1 })).status).toBe(409);
  });

  it('paying every instalment completes the loan regularly', async () => {
    const { loanId } = await activeLoan();
    const r = await pay(staff.token, { loanId, amount: 13440 });
    expect(r.body.payment.type).toBe('FULL_SETTLEMENT');
    const loan = await dbq.loan(loanId);
    expect(loan!.status).toBe('COMPLETED');
    expect(loan!.closureType).toBe('REGULAR');
    expect(loan!.outstandingTotal).toBe(0);
  });

  it('outstanding balance always equals the sum of instalment remainders', async () => {
    const { loanId } = await activeLoan();
    for (const amt of [333.33, 1000, 0.67, 2500]) await pay(staff.token, { loanId, amount: amt, confirmDuplicate: true });
    const loan = await dbq.loan(loanId);
    const insts = await dbq.instalments(loanId, eq(instalments.cancelled, false));
    const sumRemaining = insts.reduce((a, i) => a + i.remaining, 0);
    expect(loan!.outstandingTotal).toBe(sumRemaining);
    expect(loan!.totalPaid).toBe(33333 + 100000 + 67 + 250000);
    expect(loan!.outstandingTotal).toBe(1344000 - loan!.totalPaid);
  });
});

describe('reschedule', () => {
  it('supersedes future instalments without touching paid history', async () => {
    const { loanId } = await activeLoan();
    await pay(staff.token, { loanId, amount: 2240 });
    const r = await request(app).post(`${api}/loans/${loanId}/reschedule`).set(auth(admin.token)).send({ duration: 6, durationUnit: 'MONTHS', reason: 'Borrower hardship' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.loan.scheduleVersion).toBe(2);
    const cancelled = (await dbq.instalments(loanId, eq(instalments.cancelled, true))).length;
    const v2 = await dbq.instalments(loanId, eq(instalments.scheduleVersion, 2));
    expect(cancelled).toBe(10);
    expect(v2).toHaveLength(6);
    expect(v2[0].number).toBe(3);
    expect(v2.reduce((a, i) => a + i.principalDue, 0)).toBe(1000000);
    expect(await dbq.count(payments, eq(payments.loan, loanId))).toBe(1);
    const loan = await dbq.loan(loanId);
    expect(loan!.principalPaid).toBe(200000);
    expect(await dbq.count(auditLogs, eq(auditLogs.action, 'LOAN_RESCHEDULED'))).toBe(1);
    expect((await request(app).post(`${api}/loans/${loanId}/reschedule`).set(auth(staff.token)).send({ duration: 6, durationUnit: 'MONTHS', reason: 'x' })).status).toBe(403);
  });
});

describe('dashboard & reports', () => {
  it('dashboard figures come from the database', async () => {
    const { loanId } = await activeLoan();
    await pay(staff.token, { loanId, amount: 1120 });
    const d = await request(app).get(`${api}/dashboard`).set(auth(admin.token));
    expect(d.status).toBe(200);
    expect(d.body.totals.totalDistributed).toBe(1200000);
    expect(d.body.totals.todayCollection).toBe(112000);
    expect(d.body.totals.interestCollected).toBe(12000);
    expect(d.body.totals.activeLoans).toBe(1);
    expect(d.body.totals.borrowers).toBe(1);
    expect(d.body.totals.staff).toBe(2);
    expect(d.body.charts.daily.at(-1).amount).toBe(112000);
    expect(d.body.recentTransactions).toHaveLength(1);
    const sd = await request(app).get(`${api}/dashboard`).set(auth(otherStaff.token));
    expect(sd.body.totals.totalDistributed).toBe(0);
    expect(sd.body.totals.staff).toBeUndefined();
  });

  it('every report type runs and exports to PDF and Excel', async () => {
    const { loanId } = await activeLoan();
    await pay(staff.token, { loanId, amount: 1120 });
    const types = (await request(app).get(`${api}/reports`).set(auth(admin.token))).body.types;
    expect(types).toHaveLength(12);
    for (const t of types) {
      const j = await request(app).get(`${api}/reports/${t.key}`).set(auth(admin.token));
      expect(j.status, t.key).toBe(200);
      expect(Array.isArray(j.body.rows)).toBe(true);
    }
    const tx = await request(app).get(`${api}/reports/transactions?method=CASH`).set(auth(admin.token));
    expect(tx.body.rows).toHaveLength(1);
    const pdf = await request(app).get(`${api}/reports/daily-collection?format=pdf`).set(auth(admin.token)).buffer(true);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const xlsx = await request(app).get(`${api}/reports/outstanding?format=xlsx`).set(auth(admin.token)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const st = await request(app).get(`${api}/loans/${loanId}/statement.pdf`).set(auth(staff.token));
    expect(st.status).toBe(200);
  });

  it('staff performance reflects collections', async () => {
    const { loanId } = await activeLoan();
    await pay(staff.token, { loanId, amount: 1120 });
    const r = await request(app).get(`${api}/staff/performance`).set(auth(admin.token));
    const me = r.body.items.find((i: any) => i.staffId === staff.user._id);
    expect(me.totalCollected).toBe(112000);
    expect(me.activeLoans).toBe(1);
    expect(me.borrowers).toBe(1);
  });
});

describe('late fees', () => {
  it('are off by default and, when enabled, are recorded separately', async () => {
    const { loanId } = await activeLoan();
    let loan = await dbq.loan(loanId);
    expect(loan!.lateFeePaid).toBe(0);
    expect((await dbq.instalments(loanId)).every((i) => i.lateFeeDue === 0)).toBe(true);
    const s = await request(app).put(`${api}/settings`).set(auth(admin.token)).send({ lateFee: { enabled: true, type: 'FIXED', value: 50, graceDays: 0 } });
    expect(s.status).toBe(200);
    await request(app).post(`${api}/maintenance/refresh-overdue`).set(auth(admin.token));
    const fees = (await dbq.instalments(loanId, gt(instalments.lateFeeDue, 0))).map((i) => i.lateFeeDue);
    expect(fees.length).toBeGreaterThan(0);
    expect(fees.every((f) => f === 5000)).toBe(true);
    const first = await dbq.instalment(loanId, 1);
    expect(first!.principalDue).toBe(100000);
    expect(first!.interestDue).toBe(12000);
    const r = await pay(staff.token, { loanId, amount: 50 });
    expect(r.body.payment.lateFeeComponent).toBe(5000);
    loan = await dbq.loan(loanId);
    expect(loan!.lateFeePaid).toBe(5000);
  });
});

describe('postgres guarantees', () => {
  it('health check reports the database', async () => {
    const r = await request(app).get('/health');
    expect(r.status).toBe(200);
    expect(r.body.database).toBe('ok');
  });

  it('payments, receipts and audit logs cannot be edited or deleted, loans cannot be deleted', async () => {
    const { loanId } = await activeLoan();
    const r = await pay(staff.token, { loanId, amount: 1120 });
    expect(r.status).toBe(201);
    await expect(dbq.raw('update loanledger.payments set amount = 1')).rejects.toThrow(/immutable/);
    await expect(dbq.raw('delete from loanledger.payments')).rejects.toThrow(/immutable/);
    await expect(dbq.raw('update loanledger.receipts set receipt_number = $1', ['X'])).rejects.toThrow(/immutable/);
    await expect(dbq.raw('delete from loanledger.audit_logs')).rejects.toThrow(/immutable/);
    await expect(dbq.raw('delete from loanledger.loans')).rejects.toThrow(/immutable/);
    await expect(dbq.raw('delete from loanledger.instalments')).rejects.toThrow(/immutable/);
    expect(await dbq.count(payments)).toBe(1);
  });

  it('enables row level security on every table', async () => {
    const { rows } = await dbq.raw("select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'loanledger' and c.relkind = 'r'");
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.filter((r: { relrowsecurity: boolean }) => !r.relrowsecurity)).toEqual([]);
  });

  it('database constraints reject over-allocation even if the app were bypassed', async () => {
    const { loanId } = await activeLoan();
    const first = await dbq.instalment(loanId, 1);
    await expect(dbq.raw('update loanledger.instalments set principal_paid = principal_due + 1 where id = $1', [first._id])).rejects.toThrow(/check constraint/);
  });

  it('concurrent payments with different keys on one loan are serialised, never double-allocated', async () => {
    const { loanId } = await activeLoan();
    const results = await Promise.all([1000, 1200, 1500, 2000].map((amount) => pay(staff.token, { loanId, amount, confirmDuplicate: true })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const loan = await dbq.loan(loanId);
    expect(loan.totalPaid).toBe(570000);
    const insts = await dbq.instalments(loanId, eq(instalments.cancelled, false));
    expect(insts.reduce((a, i) => a + i.amountPaid, 0)).toBe(570000);
    expect(loan.outstandingTotal).toBe(1344000 - 570000);
    // outstanding chain is consistent: each payment's previous = the earlier one's current
    const chain = results.map((r) => r.body.payment).sort((a, b) => b.previousOutstanding - a.previousOutstanding);
    for (let i = 1; i < chain.length; i++) expect(chain[i].previousOutstanding).toBe(chain[i - 1].currentOutstanding);
  });
});

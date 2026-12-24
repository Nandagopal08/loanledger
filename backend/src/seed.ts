/**
 * npm run seed            -> creates the first admin account and default settings
 * npm run seed -- --demo  -> also creates 2 staff, 4 borrowers and sample loans in
 *                            each lifecycle state (no payments: record those in the app)
 *
 * Admin credentials come from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD. If the
 * password is not set a random one is generated and printed once.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Request } from 'express';
import { eq, like } from 'drizzle-orm';
import { connectDb, disconnectDb, migrate, db } from './db/client';
import { users, borrowers, nextCode, UserRow } from './db/repo';
import { env } from './config/env';
import { getSettings } from './services/settingsService';
import { createLoan, approveLoan, disburseLoan } from './services/loanService';
import { addDays, addMonthsAnchored, rupeesToPaise } from './engine';
import { today } from './utils/dates';

async function findUser(email: string): Promise<UserRow | undefined> {
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u;
}

async function main() {
  connectDb();
  await migrate(true);
  await getSettings();
  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@loanledger.local').toLowerCase();
  let admin = await findUser(email);
  if (!admin) {
    const password = process.env.SEED_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url') + '1a';
    [admin] = await db
      .insert(users)
      .values({
        employeeCode: await nextCode('ADM', 4),
        name: process.env.SEED_ADMIN_NAME || 'Administrator',
        email,
        role: 'ADMIN',
        permissions: { canCreateLoans: true },
        passwordHash: await bcrypt.hash(password, env.bcryptRounds),
        mustChangePassword: !process.env.SEED_ADMIN_PASSWORD,
      })
      .returning();
    console.log(`Created admin ${email}`);
    if (!process.env.SEED_ADMIN_PASSWORD) console.log(`Generated password (shown once): ${password}`);
  } else {
    console.log(`Admin ${email} already exists`);
  }

  if (process.argv.includes('--demo')) {
    const [demo] = await db.select({ _id: borrowers._id }).from(borrowers).where(like(borrowers.notes, '[demo]%')).limit(1);
    if (demo) {
      console.log('Demo data already present');
    } else {
      const req = { user: { id: admin._id, _id: admin._id, name: admin.name, email: admin.email, role: 'ADMIN', permissions: { canCreateLoans: true }, sessionId: '' }, ip: '127.0.0.1' } as unknown as Request;
      const staffPassword = process.env.SEED_STAFF_PASSWORD || 'Staff@12345';
      const staff: UserRow[] = [];
      for (const [name, mail] of [['Priya Sharma', 'priya@loanledger.local'], ['Arjun Nair', 'arjun@loanledger.local']]) {
        let u = await findUser(mail);
        if (!u) {
          [u] = await db
            .insert(users)
            .values({ employeeCode: await nextCode('STF', 4), name, email: mail, role: 'STAFF', permissions: { canCreateLoans: true }, passwordHash: await bcrypt.hash(staffPassword, env.bcryptRounds) })
            .returning();
        }
        staff.push(u);
      }
      const t = today();
      const people = [
        ['Ramesh Kumar', '9876543210', 'Chennai', 'Tamil Nadu', '600001', 0],
        ['Lakshmi Iyer', '9876543211', 'Coimbatore', 'Tamil Nadu', '641001', 0],
        ['Mohammed Rafi', '9876543212', 'Kochi', 'Kerala', '682001', 1],
        ['Sunita Patel', '9876543213', 'Bengaluru', 'Karnataka', '560001', 1],
      ] as const;
      const created = [];
      for (const [fullName, mobile, city, state, pincode, s] of people) {
        const [b] = await db
          .insert(borrowers)
          .values({ borrowerId: await nextCode('BRW', 6), fullName, mobile, city, state, pincode, registrationDate: addDays(t, -120), assignedStaff: staff[s]._id, notes: '[demo] sample borrower', createdBy: admin._id })
          .returning();
        created.push(b);
      }
      const plans = [
        { b: 0, principal: 50000, rate: 24, type: 'FLAT', freq: 'DAILY', dur: 100, unit: 'DAYS', start: addDays(t, -40), stage: 'active' },
        { b: 1, principal: 200000, rate: 14, type: 'REDUCING', freq: 'MONTHLY', dur: 24, unit: 'MONTHS', start: addMonthsAnchored(t, -3), stage: 'active' },
        { b: 2, principal: 30000, rate: 18, type: 'FLAT', freq: 'WEEKLY', dur: 20, unit: 'WEEKS', start: addDays(t, -50), stage: 'active' },
        { b: 3, principal: 100000, rate: 12, type: 'REDUCING', freq: 'FORTNIGHTLY', dur: 12, unit: 'MONTHS', start: t, stage: 'approved' },
        { b: 0, principal: 500000, rate: 10, type: 'REDUCING', freq: 'YEARLY', dur: 5, unit: 'YEARS', start: t, stage: 'pending' },
      ] as const;
      for (const p of plans) {
        const loan = await createLoan(req, {
          borrowerId: created[p.b]._id,
          principal: rupeesToPaise(p.principal),
          annualRatePercent: p.rate,
          interestType: p.type,
          frequency: p.freq,
          duration: p.dur,
          durationUnit: p.unit,
          startDate: p.start,
          remarks: '[demo] sample loan',
        });
        if (p.stage !== 'pending') await approveLoan(req, loan._id);
        if (p.stage === 'active') await disburseLoan(req, loan._id, p.start);
      }
      console.log(`Demo data created. Staff logins: priya@loanledger.local / arjun@loanledger.local, password ${staffPassword}`);
    }
  }
  await disconnectDb();
}

main().catch(async (e) => {
  console.error(e);
  await disconnectDb();
  process.exit(1);
});

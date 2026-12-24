import { describe, it, expect } from 'vitest';
import {
  calculateLoan,
  allocatePayment,
  applyAllocation,
  instalmentStatus,
  totalOutstanding,
  outstandingPrincipal,
  amountDue,
  classifyPayment,
  settlementQuote,
  overdueDays,
  overdueBucket,
  lateFeeFor,
  LedgerError,
  InstalmentState,
} from '../../src/engine';

function makeInstalments(): InstalmentState[] {
  const r = calculateLoan({
    principal: 1200000, // ₹12,000
    annualRatePercent: 12,
    interestType: 'FLAT',
    frequency: 'MONTHLY',
    duration: 12,
    durationUnit: 'MONTHS',
    startDate: '2026-01-01',
  });
  return r.schedule.map((s) => ({
    id: `i${s.number}`,
    number: s.number,
    dueDate: s.dueDate,
    principalDue: s.principal,
    interestDue: s.interest,
    lateFeeDue: 0,
    principalPaid: 0,
    interestPaid: 0,
    lateFeePaid: 0,
    principalWaived: 0,
    interestWaived: 0,
    lateFeeWaived: 0,
  }));
}

function apply(insts: InstalmentState[], amount: number) {
  const allocs = allocatePayment(insts, amount);
  return insts.map((i) => {
    const a = allocs.find((x) => x.id === i.id);
    return a ? applyAllocation(i, a) : i;
  });
}

describe('payment allocation', () => {
  it('each instalment is ₹1,000 principal + ₹120 interest', () => {
    const insts = makeInstalments();
    expect(insts[0].principalDue).toBe(100000);
    expect(insts[0].interestDue).toBe(12000);
    expect(totalOutstanding(insts)).toBe(1344000);
  });

  it('partial payment pays interest first, then principal, and marks partial', () => {
    let insts = makeInstalments();
    insts = apply(insts, 50000);
    expect(insts[0].interestPaid).toBe(12000);
    expect(insts[0].principalPaid).toBe(38000);
    expect(instalmentStatus(insts[0], '2026-01-15')).toBe('PARTIALLY_PAID');
    expect(instalmentStatus(insts[0], '2026-02-02')).toBe('OVERDUE');
    expect(totalOutstanding(insts)).toBe(1344000 - 50000);
    expect(outstandingPrincipal(insts)).toBe(1200000 - 38000);
  });

  it('advance payment flows into future instalments in order', () => {
    let insts = makeInstalments();
    expect(classifyPayment(insts, 300000, '2026-02-01')).toBe('ADVANCE');
    insts = apply(insts, 300000); // 2 full EMIs (2 x 1,12,000) + 76,000
    expect(instalmentStatus(insts[0], '2026-02-01')).toBe('PAID');
    expect(instalmentStatus(insts[1], '2026-02-01')).toBe('PAID');
    expect(insts[2].interestPaid).toBe(12000);
    expect(insts[2].principalPaid).toBe(64000);
    expect(instalmentStatus(insts[3], '2026-02-01')).toBe('PENDING');
  });

  it('rejects overpayment and non-positive amounts', () => {
    const insts = makeInstalments();
    expect(() => allocatePayment(insts, 1344001)).toThrow(LedgerError);
    expect(() => allocatePayment(insts, 0)).toThrow(LedgerError);
    expect(() => allocatePayment(insts, 10.5)).toThrow(LedgerError);
    const paid = apply(insts, 1344000);
    expect(totalOutstanding(paid)).toBe(0);
    expect(() => allocatePayment(paid, 100)).toThrow(/no outstanding/);
  });

  it('classifies regular, partial and full settlement payments', () => {
    const insts = makeInstalments();
    expect(classifyPayment(insts, 112000, '2026-02-01')).toBe('REGULAR');
    expect(classifyPayment(insts, 1000, '2026-02-01')).toBe('PARTIAL');
    expect(classifyPayment(insts, 1344000, '2026-02-01')).toBe('FULL_SETTLEMENT');
    expect(amountDue(insts, '2026-03-01')).toBe(224000);
    // nothing due yet: compared with the next instalment
    expect(classifyPayment(insts, 50000, '2026-01-10')).toBe('PARTIAL');
    expect(classifyPayment(insts, 112000, '2026-01-10')).toBe('REGULAR');
    expect(classifyPayment(insts, 112001, '2026-01-10')).toBe('ADVANCE');
  });
});

describe('overdue and late fees', () => {
  it('computes overdue days and buckets', () => {
    const [first] = makeInstalments();
    expect(overdueDays(first, '2026-02-01')).toBe(0);
    expect(overdueDays(first, '2026-02-08')).toBe(7);
    expect(overdueBucket(7)).toBe('1-7');
    expect(overdueBucket(8)).toBe('8-15');
    expect(overdueBucket(30)).toBe('16-30');
    expect(overdueBucket(31)).toBe('30+');
    expect(overdueBucket(0)).toBeNull();
  });

  it('late fees are off by default and kept separate from principal and interest', () => {
    const [first] = makeInstalments();
    const off = { enabled: false, type: 'FIXED' as const, value: 5000, graceDays: 0, maxPerInstalment: 0 };
    expect(lateFeeFor(first, '2026-03-01', off)).toBe(0);
    const fixed = { ...off, enabled: true, graceDays: 3 };
    expect(lateFeeFor(first, '2026-02-03', fixed)).toBe(0); // within grace
    expect(lateFeeFor(first, '2026-02-10', fixed)).toBe(5000);
    const perDay = { ...off, enabled: true, type: 'PER_DAY' as const, value: 1000, maxPerInstalment: 8000 };
    expect(lateFeeFor(first, '2026-02-06', perDay)).toBe(5000);
    expect(lateFeeFor(first, '2026-03-01', perDay)).toBe(8000); // capped
    const withFee = { ...first, lateFeeDue: 5000 };
    const allocs = allocatePayment([withFee], 6000);
    expect(allocs[0]).toMatchObject({ lateFee: 5000, interest: 1000, principal: 0 });
  });
});

describe('early closure', () => {
  it('quote collects dues, principal, accrued interest and waives future interest', () => {
    let insts = makeInstalments();
    insts = apply(insts, 112000); // first EMI paid
    // 15 Feb 2026: inst 2 (due 1 Mar) is running, 14 of 28 days elapsed
    const q = settlementQuote(insts, '2026-02-15', '2026-01-01');
    expect(q.principal).toBe(1100000);
    expect(q.interest).toBe(6000); // half of ₹120
    expect(q.interestWaived).toBe(6000 + 12000 * 10);
    expect(q.amount).toBe(1106000);
    // paying the quote clears all principal
    const after = insts.map((i) => {
      const line = q.lines.find((l) => l.id === i.id);
      if (!line) return i;
      return {
        ...i,
        principalPaid: i.principalPaid + line.principal,
        interestPaid: i.interestPaid + line.interest,
        interestWaived: i.interestWaived + line.interestWaived,
      };
    });
    expect(totalOutstanding(after)).toBe(0);
    expect(instalmentStatus(after[11], '2026-02-15')).toBe('PAID'); // principal paid, interest waived
    expect(after[11].interestWaived).toBe(12000);
    expect(instalmentStatus({ ...after[11], principalPaid: 0, principalWaived: after[11].principalDue }, '2026-02-15')).toBe('WAIVED');
    expect(instalmentStatus(after[1], '2026-02-15')).toBe('PAID');
  });

  it('includes overdue instalments in full', () => {
    const insts = makeInstalments();
    const q = settlementQuote(insts, '2026-03-01', '2026-01-01');
    // inst 1 and 2 due by 1 Mar in full; inst 3 period started 1 Mar -> 0 accrued
    expect(q.interest).toBe(24000);
    expect(q.principal).toBe(1200000);
  });
});

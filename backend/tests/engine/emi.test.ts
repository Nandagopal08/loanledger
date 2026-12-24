import { describe, it, expect } from 'vitest';
import {
  calculateLoan,
  countInstalments,
  addMonthsAnchored,
  addYearsAnchored,
  generateDueDates,
  periodicRate,
  rupeesToPaise,
  formatINR,
  EngineError,
  LoanTermsInput,
} from '../../src/engine';

const base: LoanTermsInput = {
  principal: rupeesToPaise(100000),
  annualRatePercent: 12,
  interestType: 'REDUCING',
  frequency: 'MONTHLY',
  duration: 12,
  durationUnit: 'MONTHS',
  startDate: '2026-01-01',
};

function expectAmortises(r: ReturnType<typeof calculateLoan>, principal: number) {
  const p = r.schedule.reduce((a, s) => a + s.principal, 0);
  const i = r.schedule.reduce((a, s) => a + s.interest, 0);
  expect(p).toBe(principal);
  expect(r.totalPrincipal).toBe(principal);
  expect(r.totalInterest).toBe(i);
  expect(r.totalRepayment).toBe(p + i);
  expect(r.schedule.at(-1)!.closingBalance).toBe(0);
  for (const row of r.schedule) {
    expect(Number.isInteger(row.principal)).toBe(true);
    expect(Number.isInteger(row.interest)).toBe(true);
    expect(row.emi).toBe(row.principal + row.interest);
    expect(row.closingBalance).toBe(row.openingBalance - row.principal);
  }
}

describe('reducing balance', () => {
  it('matches the textbook EMI: ₹1,00,000 @ 12% for 12 months = ₹8,884.88', () => {
    const r = calculateLoan(base);
    expect(r.emi).toBe(888488);
    expect(r.numberOfInstalments).toBe(12);
    expect(r.schedule[0].interest).toBe(100000); // 1% of 1,00,000 = ₹1,000.00
    expect(r.schedule[0].principal).toBe(788488);
    expectAmortises(r, base.principal);
    // last instalment absorbs rounding but stays within a few paise of the EMI
    expect(Math.abs(r.lastEmi - r.emi)).toBeLessThan(20);
    expect(r.totalInterest).toBe(r.totalRepayment - base.principal);
  });

  it('equals P r (1+r)^n / ((1+r)^n - 1) for equal periods', () => {
    const P = 50000000; // ₹5,00,000
    const rate = 10.5;
    const n = 60;
    const r = rate / 100 / 12;
    const textbook = (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
    const res = calculateLoan({ ...base, principal: P, annualRatePercent: rate, duration: 5, durationUnit: 'YEARS' });
    expect(res.numberOfInstalments).toBe(60);
    expect(Math.abs(res.emi - textbook)).toBeLessThan(1);
    expectAmortises(res, P);
  });

  it('weekly reducing uses 7/365 of the annual rate per week (NOMINAL)', () => {
    const res = calculateLoan({ ...base, frequency: 'WEEKLY', duration: 26, durationUnit: 'WEEKS', annualRatePercent: 36.5 });
    expect(res.numberOfInstalments).toBe(26);
    // 36.5% x 7/365 = 0.7% per week -> first-week interest = 0.7% of 1,00,000
    expect(res.schedule[0].interest).toBe(70000);
    expect(res.schedule[1].dueDate).toBe('2026-01-15');
    expectAmortises(res, base.principal);
  });

  it('ACT_365 accrues by actual days in each month', () => {
    const res = calculateLoan({ ...base, dayCount: 'ACT_365', annualRatePercent: 36.5 });
    // Jan has 31 days: 1,00,000 x 36.5% x 31/365 = ₹3,100
    expect(res.schedule[0].interest).toBe(310000);
    expect(res.schedule[0].days).toBe(31);
    expect(res.schedule[1].days).toBe(28); // Feb 2026
    expectAmortises(res, base.principal);
  });

  it('ACT_ACT uses 366 days for periods inside a leap year', () => {
    const r1 = periodicRate(36.6, 'MONTHLY', 'ACT_ACT', '2024-01-01', '2024-02-01');
    expect(r1.toNumber()).toBeCloseTo(0.366 * 31 / 366, 12);
    // period crossing 31 Dec 2023 -> 1 Jan 2024 splits between 365 and 366
    const r2 = periodicRate(36.5, 'MONTHLY', 'ACT_ACT', '2023-12-15', '2024-01-15');
    expect(r2.toNumber()).toBeCloseTo(0.365 * (17 / 365 + 14 / 366), 12);
    const res = calculateLoan({ ...base, startDate: '2024-01-01', dayCount: 'ACT_ACT' });
    expect(res.schedule[1].days).toBe(29); // Feb 2024
    expectAmortises(res, base.principal);
  });
});

describe('flat interest', () => {
  it('₹1,00,000 @ 12% flat for 1 year monthly', () => {
    const r = calculateLoan({ ...base, interestType: 'FLAT' });
    expect(r.totalInterest).toBe(1200000); // ₹12,000
    expect(r.totalRepayment).toBe(11200000);
    expect(r.emi).toBe(933333); // 1,12,000 / 12 = 9,333.33
    expect(r.lastEmi).toBe(11200000 - 933333 * 11);
    expect(r.schedule.every((s) => s.interest === 100000)).toBe(true);
    expectAmortises(r, base.principal);
  });

  it('daily flat: 30 days @ 36.5% -> interest = 3% of principal', () => {
    const r = calculateLoan({ ...base, interestType: 'FLAT', frequency: 'DAILY', duration: 30, durationUnit: 'DAYS', annualRatePercent: 36.5 });
    expect(r.numberOfInstalments).toBe(30);
    expect(r.totalInterest).toBe(300000);
    expect(r.firstPaymentDate).toBe('2026-01-02');
    expect(r.lastPaymentDate).toBe('2026-01-31');
    expectAmortises(r, base.principal);
  });

  it('15-day flat over 6 months uses 15 calendar-day steps', () => {
    const r = calculateLoan({ ...base, interestType: 'FLAT', frequency: 'FORTNIGHTLY', duration: 6, durationUnit: 'MONTHS' });
    // 1 Jan -> 1 Jul 2026 is 181 days -> 12 whole 15-day periods
    expect(r.numberOfInstalments).toBe(12);
    expect(r.schedule[0].dueDate).toBe('2026-01-16');
    expect(r.schedule[1].dueDate).toBe('2026-01-31');
    expect(r.schedule[2].dueDate).toBe('2026-02-15');
    expect(r.totalInterest).toBe(600000); // 12% x 0.5 years
    expectAmortises(r, base.principal);
  });

  it('yearly flat over 3 years', () => {
    const r = calculateLoan({ ...base, interestType: 'FLAT', frequency: 'YEARLY', duration: 3, durationUnit: 'YEARS' });
    expect(r.numberOfInstalments).toBe(3);
    expect(r.schedule.map((s) => s.dueDate)).toEqual(['2027-01-01', '2028-01-01', '2029-01-01']);
    expect(r.totalInterest).toBe(3600000);
    expectAmortises(r, base.principal);
  });
});

describe('frequencies and instalment counts', () => {
  it.each([
    ['DAILY', 1, 'YEARS', '2026-01-01', 365],
    ['DAILY', 1, 'YEARS', '2028-01-01', 366],
    ['WEEKLY', 1, 'YEARS', '2026-01-01', 52],
    ['FORTNIGHTLY', 1, 'YEARS', '2026-01-01', 24],
    ['MONTHLY', 2, 'YEARS', '2026-01-01', 24],
    ['YEARLY', 5, 'YEARS', '2026-01-01', 5],
    ['WEEKLY', 10, 'WEEKS', '2026-01-01', 10],
    ['DAILY', 100, 'DAYS', '2026-01-01', 100],
  ] as const)('%s for %d %s from %s -> %d instalments', (freq, dur, unit, start, n) => {
    expect(countInstalments(start, freq, dur, unit)).toBe(n);
    const r = calculateLoan({ ...base, frequency: freq, duration: dur, durationUnit: unit, startDate: start });
    expect(r.schedule).toHaveLength(n);
    expectAmortises(r, base.principal);
  });

  it('rejects a duration shorter than one period', () => {
    expect(() => calculateLoan({ ...base, frequency: 'YEARLY', duration: 6, durationUnit: 'MONTHS' })).toThrow(EngineError);
  });

  it('honours a custom first EMI date', () => {
    const r = calculateLoan({ ...base, firstEmiDate: '2026-01-10' });
    expect(r.firstPaymentDate).toBe('2026-01-10');
    expect(r.lastPaymentDate).toBe('2026-12-10');
    expect(r.numberOfInstalments).toBe(12);
  });

  it('rejects a first EMI date on or before the start date', () => {
    expect(() => calculateLoan({ ...base, firstEmiDate: '2026-01-01' })).toThrow(EngineError);
  });
});

describe('zero interest', () => {
  it('splits principal equally and the last instalment takes the remainder', () => {
    const r = calculateLoan({ ...base, principal: 100000, annualRatePercent: 0, duration: 3, durationUnit: 'MONTHS' });
    expect(r.schedule.map((s) => s.emi)).toEqual([33333, 33333, 33334]);
    expect(r.totalInterest).toBe(0);
    const f = calculateLoan({ ...base, principal: 100000, annualRatePercent: 0, interestType: 'FLAT', duration: 3, durationUnit: 'MONTHS' });
    expect(f.schedule.map((s) => s.emi)).toEqual([33333, 33333, 33334]);
  });
});

describe('calendar handling', () => {
  it('month-end: 31 Jan steps to 28 Feb, 31 Mar, 30 Apr without drifting', () => {
    expect(generateDueDates('2026-01-31', 'MONTHLY', 4)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(addMonthsAnchored('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonthsAnchored('2026-12-31', 2)).toBe('2027-02-28');
  });

  it('monthly loan starting 31 Dec keeps month-end due dates', () => {
    const r = calculateLoan({ ...base, startDate: '2025-12-31', duration: 3, durationUnit: 'MONTHS' });
    expect(r.schedule.map((s) => s.dueDate)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('leap year: 29 Feb anniversaries fall on 28 Feb and return to 29 Feb', () => {
    expect(generateDueDates('2024-02-29', 'YEARLY', 5)).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);
    expect(addYearsAnchored('2028-02-29', 1)).toBe('2029-02-28');
  });

  it('daily schedule crosses 29 Feb in a leap year', () => {
    const r = calculateLoan({ ...base, frequency: 'DAILY', duration: 3, durationUnit: 'DAYS', startDate: '2028-02-27' });
    expect(r.schedule.map((s) => s.dueDate)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  });
});

describe('rounding', () => {
  it('final instalment absorbs rounding so the balance is exactly zero', () => {
    for (const P of [1, 7, 99999, 333333, 1000001]) {
      for (const type of ['FLAT', 'REDUCING'] as const) {
        const r = calculateLoan({ ...base, principal: P, interestType: type, annualRatePercent: 17.75, duration: 7, durationUnit: 'MONTHS' });
        expectAmortises(r, P);
      }
    }
  });

  it('rounds EMI to whole rupees when requested', () => {
    const r = calculateLoan({ ...base, roundingUnit: 100 });
    expect(r.emi % 100).toBe(0);
    expect(r.emi).toBe(888500);
    expectAmortises(r, base.principal);
  });

  it('processing fee reduces net disbursement but not the schedule', () => {
    const r = calculateLoan({ ...base, processingFee: 200000 });
    expect(r.netDisbursement).toBe(base.principal - 200000);
    expect(r.totalPrincipal).toBe(base.principal);
  });
});

describe('money helpers', () => {
  it('converts rupees to paise exactly and formats Indian grouping', () => {
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise(1234.56)).toBe(123456);
    expect(() => rupeesToPaise('1.234')).toThrow();
    expect(formatINR(12345678)).toBe('₹1,23,456.78');
    expect(formatINR(100)).toBe('₹1.00');
    expect(formatINR(1000000000)).toBe('₹1,00,00,000.00');
  });
});

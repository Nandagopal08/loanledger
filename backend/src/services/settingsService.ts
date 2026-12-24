import { eq } from 'drizzle-orm';
import { db, Exec } from '../db/client';
import { appSettings, SettingsSections } from '../db/schema';
import { LateFeePolicy, DayCountConvention } from '../engine';

export const DEFAULT_SETTINGS: SettingsSections = {
  organisation: { name: 'LoanLedger', address: '', phone: '' },
  calculation: { defaultDayCount: 'NOMINAL', roundingUnit: 1 },
  lateFee: { enabled: false, type: 'FIXED', value: 0, graceDays: 0, maxPerInstalment: 0 },
  loans: { staffCanCreateByDefault: false, allowEarlySettlement: true },
  reminders: { enabled: true, daysBefore: 1 },
};

export type Settings = SettingsSections & { _id: string; key: string; updatedBy: string | null; createdAt: Date; updatedAt: Date };

/** The single global settings row, created on first use, with defaults filled in. */
export async function getSettings(ex: Exec = db): Promise<Settings> {
  let [row] = await ex.select().from(appSettings).where(eq(appSettings.key, 'global'));
  if (!row) {
    await ex.insert(appSettings).values({ key: 'global' }).onConflictDoNothing();
    [row] = await ex.select().from(appSettings).where(eq(appSettings.key, 'global'));
  }
  return {
    ...row,
    organisation: { ...DEFAULT_SETTINGS.organisation, ...row.organisation },
    calculation: { ...DEFAULT_SETTINGS.calculation, ...row.calculation },
    lateFee: { ...DEFAULT_SETTINGS.lateFee, ...row.lateFee },
    loans: { ...DEFAULT_SETTINGS.loans, ...row.loans },
    reminders: { ...DEFAULT_SETTINGS.reminders, ...row.reminders },
  };
}

export function lateFeePolicy(s: Settings): LateFeePolicy {
  const lf = s.lateFee;
  return {
    enabled: Boolean(lf.enabled),
    type: lf.type ?? 'FIXED',
    value: lf.value ?? 0,
    graceDays: lf.graceDays ?? 0,
    maxPerInstalment: lf.maxPerInstalment ?? 0,
  };
}

export function calcDefaults(s: Settings): { dayCount: DayCountConvention; roundingUnit: 1 | 100 } {
  return {
    dayCount: (s.calculation.defaultDayCount ?? 'NOMINAL') as DayCountConvention,
    roundingUnit: s.calculation.roundingUnit === 100 ? 100 : 1,
  };
}

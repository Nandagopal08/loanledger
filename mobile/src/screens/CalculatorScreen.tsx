import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text, Button, ActivityIndicator, Divider, TextInput } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, DateField, ChoiceChips, KV, Row, SectionTitle, ErrorBanner } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, fmtDate, todayISO, isRupeeAmount, FREQ_LABEL } from '../utils/format';
import { useDebounced } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import type { CalcResult } from '../api/types';
import type { ScreenProps, TermsDraft } from '../navigation/types';

export const DEFAULT_TERMS: TermsDraft = {
  principal: '100000',
  annualRatePercent: '12',
  interestType: 'REDUCING',
  frequency: 'MONTHLY',
  duration: '12',
  durationUnit: 'MONTHS',
  startDate: todayISO(),
  firstEmiDate: null,
  processingFee: '',
};

export function termsPayload(t: TermsDraft) {
  return {
    principal: t.principal.trim(),
    annualRatePercent: Number(t.annualRatePercent),
    interestType: t.interestType,
    frequency: t.frequency,
    duration: Number(t.duration),
    durationUnit: t.durationUnit,
    startDate: t.startDate,
    firstEmiDate: t.firstEmiDate || null,
    ...(t.processingFee.trim() ? { processingFee: t.processingFee.trim() } : {}),
  };
}

export function localTermErrors(t: TermsDraft): Record<string, string> {
  const e: Record<string, string> = {};
  if (!isRupeeAmount(t.principal)) e.principal = 'Enter an amount (max 2 decimals)';
  const r = Number(t.annualRatePercent);
  if (t.annualRatePercent.trim() === '' || !Number.isFinite(r) || r < 0 || r > 200) e.annualRatePercent = '0 to 200';
  if (!/^\d+$/.test(t.duration) || Number(t.duration) < 1) e.duration = 'Whole number, 1 or more';
  if (t.processingFee.trim() && !/^\d+(\.\d{1,2})?$/.test(t.processingFee.trim())) e.processingFee = 'Invalid amount';
  return e;
}

export function TermsForm({ value, onChange, errors }: { value: TermsDraft; onChange: (t: TermsDraft) => void; errors: Record<string, string> }) {
  const set = <K extends keyof TermsDraft>(k: K, v: TermsDraft[K]) => onChange({ ...value, [k]: v });
  return (
    <>
      <Field label="Loan amount (₹)" value={value.principal} onChangeText={(v) => set('principal', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" error={errors.principal} left={<TextInput.Icon icon="currency-inr" />} />
      <Row>
        <View style={{ flex: 1 }}>
          <Field label="Interest % p.a." value={value.annualRatePercent} onChangeText={(v) => set('annualRatePercent', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" error={errors.annualRatePercent} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Processing fee (₹)" value={value.processingFee} onChangeText={(v) => set('processingFee', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" error={errors.processingFee} placeholder="Optional" />
        </View>
      </Row>
      <ChoiceChips label="Interest type" value={value.interestType} onChange={(v) => set('interestType', v)} options={[{ value: 'REDUCING', label: 'Reducing balance' }, { value: 'FLAT', label: 'Flat' }]} />
      <ChoiceChips label="EMI frequency" value={value.frequency} onChange={(v) => onChange({ ...value, frequency: v, firstEmiDate: null })} options={(Object.keys(FREQ_LABEL) as TermsDraft['frequency'][]).map((f) => ({ value: f, label: FREQ_LABEL[f] }))} />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ width: 110 }}>
          <Field label="Duration" value={value.duration} onChangeText={(v) => set('duration', v.replace(/[^0-9]/g, ''))} keyboardType="number-pad" error={errors.duration} />
        </View>
        <View style={{ flex: 1, paddingTop: 4 }}>
          <ChoiceChips value={value.durationUnit} onChange={(v) => set('durationUnit', v)} options={[{ value: 'DAYS', label: 'Days' }, { value: 'WEEKS', label: 'Weeks' }, { value: 'MONTHS', label: 'Months' }, { value: 'YEARS', label: 'Years' }]} />
        </View>
      </Row>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <DateField label="Loan start date" value={value.startDate} onChange={(v) => onChange({ ...value, startDate: v ?? todayISO(), firstEmiDate: null })} error={errors.startDate} />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="First EMI date" value={value.firstEmiDate} onChange={(v) => set('firstEmiDate', v)} optional error={errors.firstEmiDate} />
        </View>
      </Row>
    </>
  );
}

export function ResultSummary({ r }: { r: CalcResult }) {
  return (
    <>
      <View style={{ alignItems: 'center', paddingVertical: spacing.sm }}>
        <Text style={{ color: colors.muted }}>EMI ({r.numberOfInstalments} instalments)</Text>
        <Text variant="displaySmall" style={{ fontWeight: '800', color: colors.primary }}>{inr(r.emi)}</Text>
        {r.lastEmi !== r.emi ? <Text style={{ color: colors.muted, fontSize: 12 }}>Last instalment {inr(r.lastEmi)} (rounding adjustment)</Text> : null}
      </View>
      <Divider style={{ marginVertical: spacing.sm }} />
      <KV label="Total principal" value={inr(r.totalPrincipal)} />
      <KV label="Total interest" value={inr(r.totalInterest)} valueColor={colors.warning} />
      <KV label="Total repayment" value={inr(r.totalRepayment)} bold />
      {r.processingFee > 0 ? <KV label="Processing fee / net disbursed" value={`${inr(r.processingFee)} / ${inr(r.netDisbursement)}`} /> : null}
      <KV label="Number of instalments" value={String(r.numberOfInstalments)} />
      <KV label="First payment" value={fmtDate(r.firstPaymentDate)} />
      <KV label="Last payment" value={fmtDate(r.lastPaymentDate)} />
      <KV label="Maturity date" value={fmtDate(r.maturityDate)} />
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: spacing.sm }}>{r.convention}</Text>
    </>
  );
}

export default function CalculatorScreen({ navigation, route }: ScreenProps<'Calculator'>) {
  const { canCreateLoans } = useAuth();
  const [terms, setTerms] = useState<TermsDraft>({ ...DEFAULT_TERMS, ...(route.params?.initial ?? {}) });
  const [result, setResult] = useState<CalcResult | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const debounced = useDebounced(terms, 350);
  const localErrors = localTermErrors(terms);

  // Instant recalculation: every change is sent to the server engine (debounced).
  useEffect(() => {
    if (Object.keys(localTermErrors(debounced)).length) return;
    let cancelled = false;
    setBusy(true);
    api
      .post<CalcResult>('/loans/calculate', termsPayload(debounced))
      .then((r) => {
        if (cancelled) return;
        setResult(r);
        setError(null);
        setServerErrors({});
      })
      .catch((e: ApiError) => {
        if (cancelled) return;
        setServerErrors(e.fieldErrors());
        setError(e.message === 'Validation failed' ? null : e.message);
        setResult(null);
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  return (
    <Screen>
      <Card>
        <TermsForm value={terms} onChange={setTerms} errors={{ ...serverErrors, ...localErrors }} />
      </Card>
      <ErrorBanner message={error} />
      <SectionTitle action={busy ? <ActivityIndicator size={16} /> : undefined}>Result</SectionTitle>
      {result ? (
        <Card>
          <ResultSummary r={result} />
          <Row style={{ marginTop: spacing.md }}>
            <Button mode="outlined" icon="table" style={{ flex: 1 }} onPress={() => navigation.navigate('Schedule', { result, title: 'Repayment schedule' })}>Schedule</Button>
            {canCreateLoans ? (
              <Button mode="contained" icon="content-save" style={{ flex: 1 }} onPress={() => navigation.navigate('LoanForm', { terms })}>Save as loan</Button>
            ) : null}
          </Row>
        </Card>
      ) : !busy ? (
        <Card><Text style={{ color: colors.muted }}>Enter the loan details to see the EMI.</Text></Card>
      ) : null}
    </Screen>
  );
}

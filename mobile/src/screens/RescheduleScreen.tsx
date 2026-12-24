import React, { useState } from 'react';
import { Text, Button } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, DateField, ChoiceChips, ErrorBanner, Row, confirm } from '../components/ui';
import { colors, spacing } from '../theme';
import { FREQ_LABEL, todayISO } from '../utils/format';
import type { ScreenProps } from '../navigation/types';
import { View } from 'react-native';

export default function RescheduleScreen({ route, navigation }: ScreenProps<'Reschedule'>) {
  const { id } = route.params;
  const [f, setF] = useState({ effectiveDate: todayISO(), annualRatePercent: '', interestType: '' as '' | 'FLAT' | 'REDUCING', frequency: '' as string, duration: '6', durationUnit: 'MONTHS' as 'DAYS' | 'WEEKS' | 'MONTHS' | 'YEARS', reason: '' });
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (f.reason.trim().length < 3) return setErrors({ reason: 'A reason is required for the audit trail' });
    if (!(await confirm('Reschedule loan', 'Future instalments will be superseded (kept for history) and a new schedule created for the unpaid principal. Instalments already due stay owed. Continue?', 'Reschedule'))) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/loans/${id}/reschedule`, {
        effectiveDate: f.effectiveDate,
        duration: Number(f.duration),
        durationUnit: f.durationUnit,
        reason: f.reason.trim(),
        ...(f.annualRatePercent ? { annualRatePercent: Number(f.annualRatePercent) } : {}),
        ...(f.interestType ? { interestType: f.interestType } : {}),
        ...(f.frequency ? { frequency: f.frequency } : {}),
      });
      navigation.goBack();
    } catch (e) {
      setErrors((e as ApiError).fieldErrors());
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card style={{ backgroundColor: colors.warningSoft }}>
        <Text>Rescheduling never edits paid instalments. Instalments due on or before the effective date stay as they are. Later ones are marked superseded and replaced by a new schedule version. Every reschedule is recorded in the audit log.</Text>
      </Card>
      <ErrorBanner message={error} />
      <Card>
        <DateField label="Effective date" value={f.effectiveDate} onChange={(v) => setF({ ...f, effectiveDate: v ?? todayISO() })} />
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 110 }}>
            <Field label="New duration" value={f.duration} onChangeText={(v) => setF({ ...f, duration: v.replace(/\D/g, '') })} keyboardType="number-pad" error={errors.duration} />
          </View>
          <View style={{ flex: 1, paddingTop: 4 }}>
            <ChoiceChips value={f.durationUnit} onChange={(v) => setF({ ...f, durationUnit: v })} options={[{ value: 'DAYS', label: 'Days' }, { value: 'WEEKS', label: 'Weeks' }, { value: 'MONTHS', label: 'Months' }, { value: 'YEARS', label: 'Years' }]} />
          </View>
        </Row>
        <Field label="New interest % p.a. (blank = unchanged)" value={f.annualRatePercent} onChangeText={(v) => setF({ ...f, annualRatePercent: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" />
        <ChoiceChips label="Interest type" value={f.interestType} onChange={(v) => setF({ ...f, interestType: v })} options={[{ value: '', label: 'Unchanged' }, { value: 'REDUCING', label: 'Reducing' }, { value: 'FLAT', label: 'Flat' }]} />
        <ChoiceChips label="EMI frequency" value={f.frequency} onChange={(v) => setF({ ...f, frequency: v })} options={[{ value: '', label: 'Unchanged' }, ...Object.entries(FREQ_LABEL).map(([value, label]) => ({ value, label }))]} scroll />
        <Field label="Reason *" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} multiline error={errors.reason} />
      </Card>
      <Button mode="contained" onPress={submit} loading={busy} disabled={busy} contentStyle={{ height: 48 }} style={{ marginTop: spacing.sm }}>Reschedule</Button>
    </Screen>
  );
}

import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Alert } from '../utils/alert';
import { Text, Button, Switch } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, ChoiceChips, SectionTitle, Loading, ErrorBanner, Row } from '../components/ui';
import { colors, spacing } from '../theme';
import { paiseToInput } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

export default function AppSettingsScreen({ navigation }: ScreenProps<'AppSettings'>) {
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<{ settings: any }>('/settings').then(({ settings }) => {
      const lf = settings.lateFee;
      setS({
        orgName: settings.organisation.name,
        orgAddress: settings.organisation.address,
        orgPhone: settings.organisation.phone,
        dayCount: settings.calculation.defaultDayCount,
        roundingUnit: String(settings.calculation.roundingUnit),
        lfEnabled: lf.enabled,
        lfType: lf.type,
        lfValue: lf.type === 'PERCENT_OF_DUE' ? String(lf.value) : paiseToInput(lf.value),
        lfGrace: String(lf.graceDays),
        lfMax: paiseToInput(lf.maxPerInstalment),
        staffCreate: settings.loans.staffCanCreateByDefault,
        earlySettle: settings.loans.allowEarlySettlement,
        remEnabled: settings.reminders.enabled,
        remDays: String(settings.reminders.daysBefore),
      });
    }).catch((e) => setError(e.message));
  }, []);
  if (!s) return error ? <ErrorBanner message={error} /> : <Loading />;
  const set = (k: string, v: unknown) => setS({ ...s, [k]: v });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.put('/settings', {
        organisation: { name: s.orgName, address: s.orgAddress, phone: s.orgPhone },
        calculation: { defaultDayCount: s.dayCount, roundingUnit: Number(s.roundingUnit) },
        lateFee: { enabled: s.lfEnabled, type: s.lfType, value: s.lfValue || '0', graceDays: Number(s.lfGrace || 0), maxPerInstalment: s.lfMax || '0' },
        loans: { staffCanCreateByDefault: s.staffCreate, allowEarlySettlement: s.earlySettle },
        reminders: { enabled: s.remEnabled, daysBefore: Number(s.remDays || 0) },
      });
      Alert.alert('Saved', 'Settings updated. The change is recorded in the audit log.');
      navigation.goBack();
    } catch (e) {
      const ae = e as ApiError;
      setError(Object.values(ae.fieldErrors())[0] ?? ae.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (label: string, key: string, hint?: string) => (
    <Row style={{ justifyContent: 'space-between', marginVertical: 6 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600' }}>{label}</Text>
        {hint ? <Text style={{ color: colors.muted, fontSize: 12 }}>{hint}</Text> : null}
      </View>
      <Switch value={!!s[key]} onValueChange={(v) => set(key, v)} />
    </Row>
  );

  return (
    <Screen>
      <ErrorBanner message={error} />
      <SectionTitle>Organisation (printed on receipts)</SectionTitle>
      <Card>
        <Field label="Name" value={s.orgName} onChangeText={(v) => set('orgName', v)} />
        <Field label="Address" value={s.orgAddress} onChangeText={(v) => set('orgAddress', v)} />
        <Field label="Phone" value={s.orgPhone} onChangeText={(v) => set('orgPhone', v)} />
      </Card>
      <SectionTitle>Interest calculation</SectionTitle>
      <Card>
        <ChoiceChips label="Reducing-balance day-count convention" value={s.dayCount} onChange={(v) => set('dayCount', v)} options={[{ value: 'NOMINAL', label: 'Nominal (R/12, R×7/365…)' }, { value: 'ACT_365', label: 'Actual/365' }, { value: 'ACT_ACT', label: 'Actual/Actual (leap aware)' }]} />
        <ChoiceChips label="EMI rounding" value={s.roundingUnit} onChange={(v) => set('roundingUnit', v)} options={[{ value: '1', label: 'Nearest paisa' }, { value: '100', label: 'Nearest rupee' }]} />
        <Text style={{ color: colors.muted, fontSize: 12 }}>Applies to new calculations and loans only. Existing schedules never change.</Text>
      </Card>
      <SectionTitle>Late fees</SectionTitle>
      <Card>
        {toggle('Charge late fees', 'lfEnabled', 'Off by default. Fees are shown separately and never added to principal or interest.')}
        {s.lfEnabled ? (
          <>
            <ChoiceChips label="Type" value={s.lfType} onChange={(v) => set('lfType', v)} options={[{ value: 'FIXED', label: 'Fixed per instalment' }, { value: 'PER_DAY', label: 'Per day' }, { value: 'PERCENT_OF_DUE', label: '% of overdue EMI' }]} />
            <Field label={s.lfType === 'PERCENT_OF_DUE' ? 'Percent (%)' : 'Amount (₹)'} value={s.lfValue} onChangeText={(v) => set('lfValue', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" />
            <Row>
              <View style={{ flex: 1 }}><Field label="Grace days" value={s.lfGrace} onChangeText={(v) => set('lfGrace', v.replace(/\D/g, ''))} keyboardType="number-pad" /></View>
              <View style={{ flex: 1 }}><Field label="Max per instalment (₹, 0 = none)" value={s.lfMax} onChangeText={(v) => set('lfMax', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" /></View>
            </Row>
          </>
        ) : null}
      </Card>
      <SectionTitle>Loans & reminders</SectionTitle>
      <Card>
        {toggle('New staff can create loans', 'staffCreate', 'Default for newly registered staff')}
        {toggle('Allow early settlement', 'earlySettle')}
        {toggle('Automatic EMI reminders', 'remEnabled', 'Notifies assigned staff')}
        {s.remEnabled ? <Field label="Remind days before due" value={s.remDays} onChangeText={(v) => set('remDays', v.replace(/\D/g, '').slice(0, 1))} keyboardType="number-pad" /> : null}
      </Card>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy} contentStyle={{ height: 48 }} style={{ marginTop: spacing.sm }}>Save settings</Button>
    </Screen>
  );
}

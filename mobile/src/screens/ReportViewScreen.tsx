import React, { useLayoutEffect, useState } from 'react';
import { View, ScrollView } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, Loading, ErrorState, DateField, ChoiceChips, Row, EmptyState } from '../components/ui';
import { StaffPicker } from '../components/StaffPicker';
import { downloadAndShare } from '../components/files';
import { colors, spacing } from '../theme';
import { inr, fmtDate, fmtDateTime, FREQ_LABEL, METHOD_LABEL, todayISO } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

interface Report {
  title: string;
  columns: Array<{ key: string; label: string; type?: string }>;
  rows: Array<Record<string, any>>;
  totals?: Record<string, any>;
}

function cell(v: any, type?: string): string {
  if (v === null || v === undefined || v === '') return '-';
  if (type === 'money') return inr(Number(v));
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(String(v)) : String(v);
  if (type === 'datetime') return fmtDateTime(v);
  return String(v);
}

const PAYMENT_REPORTS = ['daily-collection', 'weekly-collection', 'monthly-collection', 'yearly-collection', 'transactions', 'staff-collection', 'interest-income'];

export default function ReportViewScreen({ route, navigation }: ScreenProps<'ReportView'>) {
  const { type, title } = route.params;
  const { isAdmin } = useAuth();
  const first = new Date();
  first.setDate(1);
  const [from, setFrom] = useState<string | null>(PAYMENT_REPORTS.includes(type) || type === 'disbursements' ? todayISO(first) : null);
  const [to, setTo] = useState<string | null>(PAYMENT_REPORTS.includes(type) || type === 'disbursements' ? todayISO() : null);
  const [staffId, setStaffId] = useState('');
  const [frequency, setFrequency] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  const query = { from: from ?? undefined, to: to ?? undefined, staffId: staffId || undefined, frequency: frequency || undefined, method: method || undefined, status: status || undefined };
  const { data, error, loading, refreshing, refresh, reload } = useApi(() => api.get<Report>(`/reports/${type}`, query), [type, from, to, staffId, frequency, method, status]);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Card>
        <Row>
          <View style={{ flex: 1 }}><DateField label="From" value={from} onChange={setFrom} optional /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={to} onChange={setTo} optional /></View>
        </Row>
        {isAdmin ? <StaffPicker label="Staff" value={staffId} onChange={setStaffId} allowAll /> : null}
        <ChoiceChips label="EMI frequency" value={frequency} onChange={setFrequency} options={[{ value: '', label: 'All' }, ...Object.entries(FREQ_LABEL).map(([value, label]) => ({ value, label }))]} scroll />
        {PAYMENT_REPORTS.includes(type) ? <ChoiceChips label="Payment method" value={method} onChange={setMethod} options={[{ value: '', label: 'All' }, ...Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }))]} scroll /> : null}
        {['disbursements', 'outstanding', 'borrowers'].includes(type) || PAYMENT_REPORTS.includes(type) ? (
          <ChoiceChips label="Loan status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...(type === 'borrowers' ? [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] : [{ value: 'ACTIVE', label: 'Active' }, { value: 'OVERDUE', label: 'Overdue' }, { value: 'COMPLETED', label: 'Completed' }])]} scroll />
        ) : null}
        <Row style={{ marginTop: spacing.sm }}>
          <Button mode="contained" icon="file-pdf-box" style={{ flex: 1 }} onPress={() => downloadAndShare(`/reports/${type}`, `${type}-${todayISO()}.pdf`, { ...query, format: 'pdf' })}>PDF</Button>
          <Button mode="contained" icon="microsoft-excel" buttonColor={colors.success} style={{ flex: 1 }} onPress={() => downloadAndShare(`/reports/${type}`, `${type}-${todayISO()}.xlsx`, { ...query, format: 'xlsx' })}>Excel</Button>
        </Row>
      </Card>
      {loading && !data ? (
        <Loading />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data!.rows.length === 0 ? (
        <EmptyState icon="file-search-outline" title="No data" message="No records match these filters." />
      ) : (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <Text style={{ padding: spacing.md, color: colors.muted }}>{data!.rows.length} rows · scroll sideways for all columns</Text>
          <ScrollView horizontal>
            <View>
              <View style={{ flexDirection: 'row', backgroundColor: colors.navy }}>
                {data!.columns.map((c) => (
                  <Text key={c.key} style={{ width: 120, padding: 8, color: '#fff', fontWeight: '700', fontSize: 11, textAlign: c.type === 'money' || c.type === 'number' ? 'right' : 'left' }}>{c.label}</Text>
                ))}
              </View>
              {[...data!.rows.slice(0, 300), ...(data!.totals ? [{ ...data!.totals, __total: true }] : [])].map((r, i) => (
                <View key={i} style={{ flexDirection: 'row', backgroundColor: r.__total ? colors.primarySoft : i % 2 ? colors.greySoft : '#fff' }}>
                  {data!.columns.map((c) => (
                    <Text key={c.key} numberOfLines={2} style={{ width: 120, padding: 8, fontSize: 11, fontWeight: r.__total ? '800' : '400', textAlign: c.type === 'money' || c.type === 'number' ? 'right' : 'left' }}>{cell(r[c.key], c.type)}</Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
          {data!.rows.length > 300 ? <Text style={{ padding: spacing.md, color: colors.muted }}>Showing first 300 rows. Export to see all.</Text> : null}
        </Card>
      )}
    </Screen>
  );
}

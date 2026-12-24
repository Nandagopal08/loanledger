import React, { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Text, SegmentedButtons, Button, Icon } from 'react-native-paper';
import { BarChart, PieChart } from 'react-native-gifted-charts';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, StatCard, SectionTitle, Loading, ErrorState, EmptyState, Row, StatusChip, s } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, inrShort, fmtDate, fmtDateTime, FREQ_LABEL, PAYMENT_TYPE_LABEL } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Series = Array<{ label: string; key: string; amount: number; count: number }>;
interface Dash {
  asOf: string;
  totals: Record<string, number>;
  charts: { daily: Series; weekly: Series; monthly: Series; yearly: Series; byFrequency: Array<{ frequency: keyof typeof FREQ_LABEL; count: number; principal: number }>; staffPerformance: Array<{ name: string; amount: number; count: number }> };
  recentTransactions: any[];
  upcomingEmis: any[];
}

const PIE_COLORS = ['#1D4ED8', '#0EA5E9', '#14B8A6', '#F59E0B', '#8B5CF6'];

export default function DashboardScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, isAdmin } = useAuth();
  const { width } = useWindowDimensions();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const { data, error, loading, refreshing, refresh, reload } = useApi(() => api.get<Dash>('/dashboard'), []);

  if (loading && !data) return <Loading label="Loading dashboard" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const d = data!;
  const t = d.totals;
  const series = d.charts[period];
  const max = Math.max(...series.map((x) => x.amount), 100);
  const chartW = width - spacing.lg * 2 - spacing.lg * 2 - 30;

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Text variant="titleLarge" style={{ fontWeight: '800', color: colors.navy }}>Hello, {user?.name.split(' ')[0]}</Text>
      <Text style={{ color: colors.muted, marginBottom: spacing.md }}>{isAdmin ? 'Business overview' : 'Your portfolio and collections'} · {fmtDate(d.asOf)}</Text>

      <Card style={{ backgroundColor: colors.navy }}>
        <Text style={{ color: '#C7D2FE' }}>Today's collection</Text>
        <Text variant="headlineMedium" style={{ color: '#fff', fontWeight: '800' }}>{inr(t.todayCollection)}</Text>
        <Row style={{ marginTop: 6, justifyContent: 'space-between' }}>
          <Text style={{ color: '#C7D2FE' }}>Expected today {inr(t.todayExpected, { decimals: false })}</Text>
          <Text style={{ color: '#86EFAC' }}>{t.todayCollectionCount} payments</Text>
        </Row>
        <Row style={{ marginTop: spacing.md }}>
          <Button mode="contained" buttonColor={colors.primary} icon="cash-plus" onPress={() => nav.navigate('Tabs', { screen: 'Collections' } as never)} style={{ flex: 1 }}>Collect</Button>
          <Button mode="outlined" textColor="#fff" style={{ flex: 1, borderColor: '#475A8A' }} icon="calculator" onPress={() => nav.navigate('Calculator')}>Calculator</Button>
        </Row>
      </Card>

      <View style={s.grid}>
        <StatCard label="Loan amount distributed" value={inrShort(t.totalDistributed)} icon="bank-transfer-out" />
        <StatCard label="Principal outstanding" value={inrShort(t.principalOutstanding)} icon="scale-balance" tone="warning" />
        <StatCard label="Total collected" value={inrShort(t.totalCollected)} icon="cash-multiple" tone="success" />
        <StatCard label="Interest collected" value={inrShort(t.interestCollected)} icon="percent-outline" tone="success" />
        <StatCard label="Active loans" value={String(t.activeLoans)} icon="file-document-outline" onPress={() => nav.navigate('Tabs', { screen: 'Loans' } as never)} hint={t.pendingApproval ? `${t.pendingApproval} pending approval` : undefined} />
        <StatCard label="Overdue loans" value={String(t.overdueLoans)} icon="alert-octagon-outline" tone="danger" hint={inr(t.overdueAmount, { decimals: false })} onPress={() => nav.navigate('Overdue')} />
        <StatCard label="Closed loans" value={String(t.closedLoans)} icon="check-decagram-outline" tone="success" />
        <StatCard label="Borrowers" value={String(t.borrowers)} icon="account-group-outline" tone="info" onPress={() => nav.navigate('Tabs', { screen: 'BorrowersTab' } as never)} />
        {isAdmin ? <StatCard label="Active staff" value={String(t.staff ?? 0)} icon="badge-account-outline" tone="info" onPress={() => nav.navigate('Staff')} /> : null}
        <StatCard label="Total outstanding" value={inrShort(t.totalOutstanding)} icon="clock-outline" tone="warning" hint="principal + interest" />
      </View>

      <SectionTitle>Collections</SectionTitle>
      <Card>
        <SegmentedButtons
          value={period}
          onValueChange={(v) => setPeriod(v as typeof period)}
          density="small"
          buttons={[
            { value: 'daily', label: 'Daily' },
            { value: 'weekly', label: 'Weekly' },
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly' },
          ]}
        />
        <Text style={{ color: colors.muted, marginTop: spacing.md }}>
          {inr(series.reduce((a, x) => a + x.amount, 0))} in this view
        </Text>
        <View style={{ marginTop: spacing.sm, marginLeft: -8 }}>
          <BarChart
            data={series.map((x) => ({ value: x.amount / 100, label: x.label, frontColor: colors.primary }))}
            width={chartW}
            height={170}
            barWidth={Math.max(8, Math.min(26, chartW / series.length - 10))}
            spacing={Math.max(4, chartW / series.length - Math.max(8, Math.min(26, chartW / series.length - 10)) - 2)}
            initialSpacing={6}
            noOfSections={4}
            maxValue={(max / 100) * 1.15}
            barBorderTopLeftRadius={4}
            barBorderTopRightRadius={4}
            yAxisThickness={0}
            xAxisColor={colors.border}
            rulesColor={colors.border}
            yAxisTextStyle={{ color: colors.muted, fontSize: 9 }}
            xAxisLabelTextStyle={{ color: colors.muted, fontSize: 8 }}
            formatYLabel={(v: string) => inrShort(Number(v) * 100)}
            isAnimated
          />
        </View>
      </Card>

      <SectionTitle>Loans by EMI frequency</SectionTitle>
      <Card>
        {d.charts.byFrequency.length === 0 ? (
          <Text style={{ color: colors.muted }}>No disbursed loans yet.</Text>
        ) : (
          <Row style={{ alignItems: 'center' }}>
            <PieChart donut radius={62} innerRadius={40} data={d.charts.byFrequency.map((f, i) => ({ value: f.count, color: PIE_COLORS[i % PIE_COLORS.length] }))} centerLabelComponent={() => <Text style={{ fontWeight: '800' }}>{d.charts.byFrequency.reduce((a, f) => a + f.count, 0)}</Text>} />
            <View style={{ flex: 1, marginLeft: spacing.md }}>
              {d.charts.byFrequency.map((f, i) => (
                <Row key={f.frequency} style={{ marginBottom: 6 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                  <Text style={{ flex: 1 }}>{FREQ_LABEL[f.frequency]}</Text>
                  <Text style={{ fontWeight: '700' }}>{f.count}</Text>
                  <Text style={{ color: colors.muted, width: 64, textAlign: 'right' }}>{inrShort(f.principal)}</Text>
                </Row>
              ))}
            </View>
          </Row>
        )}
      </Card>

      <SectionTitle>{isAdmin ? 'Staff collections this month' : 'My collections this month'}</SectionTitle>
      <Card>
        {d.charts.staffPerformance.length === 0 ? (
          <Text style={{ color: colors.muted }}>No collections recorded this month.</Text>
        ) : (
          d.charts.staffPerformance.map((p) => {
            const top = d.charts.staffPerformance[0].amount || 1;
            return (
              <View key={p.name} style={{ marginBottom: spacing.md }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '600' }}>{p.name}</Text>
                  <Text style={{ fontWeight: '700' }}>{inr(p.amount, { decimals: false })} <Text style={{ color: colors.muted, fontWeight: '400' }}>· {p.count}</Text></Text>
                </Row>
                <View style={{ height: 8, backgroundColor: colors.greySoft, borderRadius: 4, marginTop: 4 }}>
                  <View style={{ height: 8, width: `${Math.max(3, (p.amount / top) * 100)}%`, backgroundColor: colors.success, borderRadius: 4 }} />
                </View>
              </View>
            );
          })
        )}
      </Card>

      <SectionTitle action={<Button compact onPress={() => nav.navigate('Overdue')}>Overdue</Button>}>Upcoming EMIs (7 days)</SectionTitle>
      {d.upcomingEmis.length === 0 ? (
        <Card><Text style={{ color: colors.muted }}>No EMIs due in the next 7 days.</Text></Card>
      ) : (
        d.upcomingEmis.map((i) => (
          <Card key={i._id} onPress={() => nav.navigate('CollectPayment', { loanId: i.loan?._id })} style={{ paddingVertical: spacing.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }}>{i.borrower?.fullName}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{i.loan?.loanId} · #{i.number} · {FREQ_LABEL[i.loan?.frequency as keyof typeof FREQ_LABEL] ?? ''}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontWeight: '700' }}>{inr(i.remaining)}</Text>
                <StatusChip label={i.daysToDue === 0 ? 'Due today' : `In ${i.daysToDue}d`} tone={i.daysToDue === 0 ? 'warning' : 'info'} />
              </View>
            </Row>
          </Card>
        ))
      )}

      <SectionTitle action={<Button compact onPress={() => nav.navigate('Payments')}>View all</Button>}>Recent transactions</SectionTitle>
      {d.recentTransactions.length === 0 ? (
        <EmptyState icon="cash-remove" title="No payments yet" message="Collected EMIs will appear here." />
      ) : (
        d.recentTransactions.map((p) => (
          <Card key={p._id} onPress={() => nav.navigate('PaymentSuccess', { paymentId: p._id })} style={{ paddingVertical: spacing.md }}>
            <Row>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon source="arrow-bottom-left" size={18} color={colors.success} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }}>{p.borrower?.fullName}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{p.loan?.loanId} · {PAYMENT_TYPE_LABEL[p.type]} · {fmtDateTime(p.paidAt)}</Text>
              </View>
              <Text style={{ fontWeight: '800', color: colors.success }}>{inr(p.amount)}</Text>
            </Row>
          </Card>
        ))
      )}
    </Screen>
  );
}

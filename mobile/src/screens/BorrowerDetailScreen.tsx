import React, { useLayoutEffect } from 'react';
import { View, Linking } from 'react-native';
import { Text, Button, IconButton } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, KV, SectionTitle, Loading, ErrorState, StatusChip, Row, confirm, StatCard, s } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, inrShort, fmtDate, fmtDateTime, FREQ_LABEL, LOAN_STATUS_LABEL, PAYMENT_TYPE_LABEL, METHOD_LABEL, nameOf } from '../utils/format';
import type { Borrower, Loan, Payment } from '../api/types';
import type { ScreenProps } from '../navigation/types';
import { Alert } from '../utils/alert';

interface Detail {
  borrower: Borrower;
  loans: Loan[];
  payments: Payment[];
  overdueInstalments: Array<{ _id: string; number: number; dueDate: string; remaining: number; overdueDays: number; loan: { _id: string; loanId: string } }>;
  summary: { totalLoans: number; activeLoans: number; totalBorrowed: number; totalPaid: number; outstanding: number; overdue: number };
}

export default function BorrowerDetailScreen({ route, navigation }: ScreenProps<'BorrowerDetail'>) {
  const { id } = route.params;
  const { canCreateLoans } = useAuth();
  const { data, error, loading, refreshing, refresh, reload } = useApi(() => api.get<Detail>(`/borrowers/${id}`), [id]);
  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: () => <IconButton icon="pencil" iconColor="#fff" onPress={() => navigation.navigate('BorrowerForm', { id })} /> });
  }, [navigation, id]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const { borrower: b, loans, payments, overdueInstalments: od, summary } = data!;

  const toggleActive = async () => {
    const deactivate = b.active;
    if (!(await confirm(deactivate ? 'Deactivate borrower' : 'Reactivate borrower', deactivate ? 'Their loan and payment history is kept. Borrowers with open loans cannot be deactivated.' : 'Make this borrower active again?', deactivate ? 'Deactivate' : 'Reactivate', deactivate))) return;
    try {
      await api.post(`/borrowers/${id}/${deactivate ? 'deactivate' : 'reactivate'}`);
      reload();
    } catch (e) {
      Alert.alert('Not possible', (e as Error).message);
    }
  };

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text variant="titleLarge" style={{ fontWeight: '800' }}>{b.fullName}</Text>
            <Text style={{ color: colors.muted }}>{b.borrowerId} · since {fmtDate(b.registrationDate)}</Text>
          </View>
          {!b.active ? <StatusChip label="Inactive" tone="neutral" /> : null}
        </Row>
        <Row style={{ marginTop: spacing.md }}>
          <Button mode="outlined" icon="phone" compact onPress={() => Linking.openURL(`tel:${b.mobile}`)}>{b.mobile}</Button>
          <Button mode="outlined" icon="whatsapp" compact onPress={() => Linking.openURL(`https://wa.me/91${b.mobile}`)}>WhatsApp</Button>
        </Row>
        <View style={{ marginTop: spacing.sm }}>
          {b.altMobile ? <KV label="Alternate mobile" value={b.altMobile} /> : null}
          {b.email ? <KV label="Email" value={b.email} /> : null}
          {b.address || b.city ? <KV label="Address" value={[b.address, b.city, b.state, b.pincode].filter(Boolean).join(', ')} /> : null}
          {b.idDocument?.docType ? <KV label="ID document" value={`${b.idDocument.docType} ••••${b.idDocument.last4}`} /> : null}
          <KV label="Assigned staff" value={nameOf(b.assignedStaff) || '-'} />
          {b.notes ? <KV label="Notes" value={b.notes} /> : null}
        </View>
      </Card>

      <View style={s.grid}>
        <StatCard label="Outstanding" value={inrShort(summary.outstanding)} icon="scale-balance" tone="warning" />
        <StatCard label="Overdue" value={inrShort(summary.overdue)} icon="alert-octagon-outline" tone={summary.overdue ? 'danger' : 'success'} />
        <StatCard label="Total borrowed" value={inrShort(summary.totalBorrowed)} icon="bank-transfer-out" />
        <StatCard label="Total paid" value={inrShort(summary.totalPaid)} icon="cash-check" tone="success" />
      </View>

      {od.length ? (
        <>
          <SectionTitle>Overdue instalments</SectionTitle>
          <Card style={{ borderColor: colors.danger }}>
            {od.map((i) => (
              <KV key={i._id} label={`${i.loan.loanId} #${i.number} · due ${fmtDate(i.dueDate)} (${i.overdueDays}d)`} value={inr(i.remaining)} valueColor={colors.danger} />
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle action={canCreateLoans && b.active ? <Button compact icon="plus" onPress={() => navigation.navigate('LoanForm', { borrowerId: id })}>New loan</Button> : undefined}>Loans ({summary.totalLoans})</SectionTitle>
      {loans.length === 0 ? <Card><Text style={{ color: colors.muted }}>No loans yet.</Text></Card> : null}
      {loans.map((l) => (
        <Card key={l._id} onPress={() => navigation.navigate('LoanDetail', { id: l._id })} style={{ paddingVertical: spacing.md }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700' }}>{l.loanId} · {inr(l.principal, { decimals: false })}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{FREQ_LABEL[l.frequency]} EMI {inr(l.emiAmount)} · {l.interestType === 'FLAT' ? 'Flat' : 'Reducing'} {l.annualRatePercent}%</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <StatusChip status={l.status} label={LOAN_STATUS_LABEL[l.status]} />
              {['ACTIVE', 'OVERDUE'].includes(l.status) ? <Text style={{ fontSize: 12, marginTop: 2 }}>O/S {inr(l.outstandingTotal, { decimals: false })}</Text> : null}
            </View>
          </Row>
        </Card>
      ))}

      <SectionTitle action={payments.length ? <Button compact onPress={() => navigation.navigate('Payments', { borrowerId: id })}>All</Button> : undefined}>Payment history</SectionTitle>
      {payments.length === 0 ? <Card><Text style={{ color: colors.muted }}>No payments recorded.</Text></Card> : null}
      {payments.slice(0, 10).map((p) => (
        <Card key={p._id} onPress={() => navigation.navigate('PaymentSuccess', { paymentId: p._id })} style={{ paddingVertical: spacing.md }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600' }}>{p.loan?.loanId} · {PAYMENT_TYPE_LABEL[p.type]} · {METHOD_LABEL[p.method]}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{fmtDateTime(p.paidAt)} · {p.receiptNumber}</Text>
            </View>
            <Text style={{ fontWeight: '800', color: colors.success }}>{inr(p.amount)}</Text>
          </Row>
        </Card>
      ))}

      <Button mode="text" textColor={b.active ? colors.danger : colors.primary} onPress={toggleActive} style={{ marginTop: spacing.md }}>
        {b.active ? 'Deactivate borrower' : 'Reactivate borrower'}
      </Button>
    </Screen>
  );
}

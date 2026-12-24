import React, { useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { Alert } from '../utils/alert';
import { Text, Button, SegmentedButtons, Menu, IconButton, Portal, Dialog, TextInput } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, KV, SectionTitle, Loading, ErrorState, StatusChip, Row, confirm, DateField } from '../components/ui';
import { downloadAndShare, downloadAndPrint } from '../components/files';
import { colors, spacing } from '../theme';
import { inr, fmtDate, fmtDateTime, FREQ_LABEL, LOAN_STATUS_LABEL, INST_STATUS_LABEL, PAYMENT_TYPE_LABEL, METHOD_LABEL, nameOf, todayISO } from '../utils/format';
import type { Borrower, Instalment, Loan, Payment } from '../api/types';
import type { ScreenProps } from '../navigation/types';

export default function LoanDetailScreen({ route, navigation }: ScreenProps<'LoanDetail'>) {
  const { id } = route.params;
  const { isAdmin } = useAuth();
  const [tab, setTab] = useState<'schedule' | 'payments' | 'history'>('schedule');
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [disburseOpen, setDisburseOpen] = useState(false);
  const [disburseDate, setDisburseDate] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const { data, error, loading, refreshing, refresh, reload } = useApi(() => api.get<{ loan: Loan; instalments: Instalment[]; payments: Payment[] }>(`/loans/${id}`), [id]);
  const history = useApi(() => (tab === 'history' ? api.get<{ items: any[] }>(`/loans/${id}/history`) : Promise.resolve({ items: [] })), [id, tab]);

  const loan = data?.loan;
  useLayoutEffect(() => {
    navigation.setOptions({
      title: loan?.loanId ?? 'Loan',
      headerRight: () =>
        loan ? (
          <Menu visible={menu} onDismiss={() => setMenu(false)} anchor={<IconButton icon="dots-vertical" iconColor="#fff" onPress={() => setMenu(true)} />}>
            <Menu.Item leadingIcon="file-pdf-box" title="Share statement (PDF)" onPress={() => { setMenu(false); downloadAndShare(`/loans/${id}/statement.pdf`, `statement-${loan.loanId}.pdf`); }} />
            <Menu.Item leadingIcon="printer" title="Print statement" onPress={() => { setMenu(false); downloadAndPrint(`/loans/${id}/statement.pdf`, `statement-${loan.loanId}.pdf`); }} />
            {loan.status === 'PENDING_APPROVAL' ? <Menu.Item leadingIcon="pencil" title="Edit terms" onPress={() => { setMenu(false); navigation.navigate('LoanForm', { id }); }} /> : null}
            {isAdmin && ['ACTIVE', 'OVERDUE'].includes(loan.status) ? <Menu.Item leadingIcon="calendar-refresh" title="Reschedule" onPress={() => { setMenu(false); navigation.navigate('Reschedule', { id }); }} /> : null}
            {isAdmin && ['PENDING_APPROVAL', 'APPROVED'].includes(loan.status) ? <Menu.Item leadingIcon="cancel" title="Cancel loan" onPress={() => { setMenu(false); setCancelOpen(true); }} /> : null}
          </Menu>
        ) : null,
    });
  }, [navigation, loan, menu, isAdmin, id]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const { instalments, payments } = data!;
  const l = loan!;
  const b = l.borrower as Borrower;
  const current = instalments.filter((i) => !i.cancelled);
  const superseded = instalments.filter((i) => i.cancelled);

  const act = async (path: string, title: string, msg: string, body?: object) => {
    if (!(await confirm(title, msg, title))) return;
    setBusy(true);
    try {
      await api.post(`/loans/${id}/${path}`, body ?? {});
      await reload();
    } catch (e) {
      Alert.alert(`${title} failed`, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doDisburse = async () => {
    setDisburseOpen(false);
    setBusy(true);
    try {
      await api.post(`/loans/${id}/disburse`, { disbursementDate: disburseDate ?? todayISO() });
      await reload();
    } catch (e) {
      Alert.alert('Disbursement failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doCancel = async () => {
    setCancelOpen(false);
    try {
      await api.post(`/loans/${id}/cancel`, { reason: cancelReason });
      await reload();
    } catch (e) {
      Alert.alert('Cancel failed', (e as Error).message);
    }
  };

  const live = ['ACTIVE', 'OVERDUE'].includes(l.status);
  const pct = l.totalRepayment ? Math.min(100, ((l.totalPaid ?? 0) / l.totalRepayment) * 100) : 0;

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" style={{ fontWeight: '800' }} onPress={() => navigation.navigate('BorrowerDetail', { id: b._id })}>{b.fullName}</Text>
            <Text style={{ color: colors.muted }}>{b.borrowerId} · {b.mobile}</Text>
          </View>
          <StatusChip status={l.status} label={LOAN_STATUS_LABEL[l.status]} />
        </Row>
        <Row style={{ marginTop: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Principal</Text>
            <Text variant="titleLarge" style={{ fontWeight: '800' }}>{inr(l.principal, { decimals: false })}</Text>
          </View>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{FREQ_LABEL[l.frequency]} EMI</Text>
            <Text variant="titleLarge" style={{ fontWeight: '800', color: colors.primary }}>{inr(l.emiAmount)}</Text>
          </View>
        </Row>
        {live || l.status === 'COMPLETED' ? (
          <View style={{ marginTop: spacing.md }}>
            <View style={{ height: 8, backgroundColor: colors.greySoft, borderRadius: 4 }}>
              <View style={{ width: `${pct}%`, height: 8, borderRadius: 4, backgroundColor: l.status === 'OVERDUE' ? colors.danger : colors.success }} />
            </View>
            <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>Paid {inr(l.totalPaid)}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{pct.toFixed(0)}%</Text>
            </Row>
          </View>
        ) : null}
      </Card>

      {live ? (
        <Card style={{ backgroundColor: l.overdueAmount ? colors.dangerSoft : colors.primarySoft }}>
          <KV label="Outstanding (total)" value={inr(l.outstandingTotal)} bold />
          <KV label="Principal outstanding" value={inr(l.outstandingPrincipal)} />
          {l.overdueAmount ? <KV label="Overdue amount" value={inr(l.overdueAmount)} valueColor={colors.danger} bold /> : null}
          <Row style={{ marginTop: spacing.md }}>
            <Button mode="contained" icon="cash-plus" style={{ flex: 1 }} onPress={() => navigation.navigate('CollectPayment', { loanId: l._id })}>Collect EMI</Button>
            <Button mode="outlined" icon="handshake" style={{ flex: 1 }} onPress={() => navigation.navigate('CollectPayment', { loanId: l._id, settlement: true })}>Settle loan</Button>
          </Row>
        </Card>
      ) : null}

      {isAdmin && l.status === 'PENDING_APPROVAL' ? (
        <Card style={{ backgroundColor: colors.warningSoft }}>
          <Text style={{ marginBottom: spacing.sm }}>This loan is waiting for approval. Approving generates the {l.numberOfInstalments}-instalment schedule.</Text>
          <Button mode="contained" icon="check-decagram" loading={busy} disabled={busy} onPress={() => act('approve', 'Approve', `Approve ${l.loanId} for ${inr(l.principal)}?`)}>Approve loan</Button>
        </Card>
      ) : null}
      {isAdmin && l.status === 'APPROVED' ? (
        <Card style={{ backgroundColor: colors.infoSoft }}>
          <Text style={{ marginBottom: spacing.sm }}>Approved. Record the disbursement of {inr(l.principal - (l.processingFee ?? 0))} (net of fee) to activate collections.</Text>
          <Button mode="contained" icon="bank-transfer-out" loading={busy} disabled={busy} onPress={() => { setDisburseDate(l.startDate); setDisburseOpen(true); }}>Disburse</Button>
        </Card>
      ) : null}
      {isAdmin && live && l.outstandingTotal === 0 ? (
        <Button mode="contained" onPress={() => act('close', 'Close', 'Close this fully paid loan?')}>Close loan</Button>
      ) : null}

      <SectionTitle>Terms</SectionTitle>
      <Card>
        <KV label="Interest" value={`${l.interestType === 'FLAT' ? 'Flat' : 'Reducing balance'} · ${l.annualRatePercent}% p.a.`} />
        {l.interestType === 'REDUCING' ? <KV label="Day-count convention" value={l.dayCount} /> : null}
        <KV label="Duration" value={`${l.duration} ${l.durationUnit.toLowerCase()} · ${l.numberOfInstalments} instalments`} />
        <KV label="Total interest" value={inr(l.totalInterest)} />
        <KV label="Total repayment" value={inr(l.totalRepayment)} />
        {l.processingFee ? <KV label="Processing fee" value={inr(l.processingFee)} /> : null}
        <KV label="Start date" value={fmtDate(l.startDate)} />
        {l.disbursementDate ? <KV label="Disbursed on" value={fmtDate(l.disbursementDate)} /> : null}
        <KV label="First EMI" value={fmtDate(l.firstEmiDate)} />
        <KV label="Maturity" value={fmtDate(l.maturityDate)} />
        <KV label="Assigned staff" value={nameOf(l.assignedStaff) || '-'} />
        {l.interestWaived ? <KV label="Interest waived (early closure)" value={inr(l.interestWaived)} /> : null}
        {l.lateFeePaid ? <KV label="Late fees paid" value={inr(l.lateFeePaid)} /> : null}
        {l.scheduleVersion > 1 ? <KV label="Schedule version" value={`v${l.scheduleVersion} (rescheduled)`} /> : null}
        {l.remarks ? <KV label="Remarks" value={l.remarks} /> : null}
      </Card>

      <SegmentedButtons value={tab} onValueChange={(v) => setTab(v as typeof tab)} style={{ marginVertical: spacing.md }} buttons={[{ value: 'schedule', label: `Schedule (${current.length})` }, { value: 'payments', label: `Payments (${payments.length})` }, { value: 'history', label: 'History' }]} />

      {tab === 'schedule' ? (
        current.length === 0 ? (
          <Card><Text style={{ color: colors.muted }}>The schedule is generated when the loan is approved.</Text></Card>
        ) : (
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {current.map((i, idx) => (
              <View key={i._id} style={{ flexDirection: 'row', alignItems: 'center', padding: spacing.md, backgroundColor: idx % 2 ? colors.greySoft : '#fff' }}>
                <Text style={{ width: 30, color: colors.muted }}>{i.number}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '600' }}>{fmtDate(i.dueDate)}</Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>P {inr(i.principalDue, { decimals: false })} · I {inr(i.interestDue, { decimals: false })}{i.lateFeeDue ? ` · Late fee ${inr(i.lateFeeDue, { decimals: false })}` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontWeight: '700' }}>{inr(i.emiAmount + (i.lateFeeDue ?? 0))}</Text>
                  {i.status !== 'PAID' && i.amountPaid > 0 ? <Text style={{ fontSize: 11, color: colors.muted }}>left {inr(i.remaining)}</Text> : null}
                  <StatusChip status={i.status} label={INST_STATUS_LABEL[i.status]} />
                </View>
              </View>
            ))}
            {superseded.length ? <Text style={{ padding: spacing.md, color: colors.muted, fontSize: 12 }}>{superseded.length} instalments from earlier schedule versions were superseded by a reschedule and are kept for history.</Text> : null}
          </Card>
        )
      ) : null}

      {tab === 'payments' ? (
        payments.length === 0 ? (
          <Card><Text style={{ color: colors.muted }}>No payments yet.</Text></Card>
        ) : (
          payments.map((p) => (
            <Card key={p._id} onPress={() => navigation.navigate('PaymentSuccess', { paymentId: p._id })} style={{ paddingVertical: spacing.md }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '600' }}>{PAYMENT_TYPE_LABEL[p.type]} · {METHOD_LABEL[p.method]}</Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>{fmtDateTime(p.paidAt)} · {p.receiptNumber} · by {p.receivedBy?.name}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: colors.success }}>{inr(p.amount)}</Text>
              </Row>
            </Card>
          ))
        )
      ) : null}

      {tab === 'history' ? (
        <Card>
          {(history.data?.items ?? []).map((h) => (
            <View key={h._id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
              <Text style={{ fontWeight: '700' }}>{h.action.replace(/_/g, ' ')}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{fmtDateTime(h.createdAt)} · {h.actorName}</Text>
              {h.summary ? <Text style={{ fontSize: 12 }}>{h.summary}</Text> : null}
            </View>
          ))}
          {history.loading ? <Text style={{ color: colors.muted }}>Loading…</Text> : null}
        </Card>
      ) : null}

      <Portal>
        <Dialog visible={disburseOpen} onDismiss={() => setDisburseOpen(false)}>
          <Dialog.Title>Record disbursement</Dialog.Title>
          <Dialog.Content>
            <Text style={{ marginBottom: spacing.md }}>Net amount {inr(l.principal - (l.processingFee ?? 0))}. The date must be before the first EMI ({fmtDate(l.firstEmiDate)}).</Text>
            <DateField label="Disbursement date" value={disburseDate} onChange={setDisburseDate} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDisburseOpen(false)}>Cancel</Button>
            <Button onPress={doDisburse}>Disburse</Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={cancelOpen} onDismiss={() => setCancelOpen(false)}>
          <Dialog.Title>Cancel loan</Dialog.Title>
          <Dialog.Content>
            <TextInput mode="outlined" label="Reason" value={cancelReason} onChangeText={setCancelReason} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCancelOpen(false)}>Back</Button>
            <Button textColor={colors.danger} disabled={cancelReason.trim().length < 3} onPress={doCancel}>Cancel loan</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

import React from 'react';
import { View } from 'react-native';
import { Text, Button, Icon } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { Screen, Card, KV, Loading, ErrorState, Row } from '../components/ui';
import { downloadAndShare, downloadAndPrint } from '../components/files';
import { colors, spacing } from '../theme';
import { inr, fmtDateTime, METHOD_LABEL, PAYMENT_TYPE_LABEL } from '../utils/format';
import type { Payment, Receipt } from '../api/types';
import type { ScreenProps } from '../navigation/types';

/** Shown right after recording a payment, and when opening any past payment. */
export default function PaymentSuccessScreen({ route, navigation }: ScreenProps<'PaymentSuccess'>) {
  const { paymentId } = route.params;
  const { data, error, loading, reload } = useApi(() => api.get<{ payment: Payment & { borrower: any; loan: any } }>(`/payments/${paymentId}`), [paymentId], { reloadOnFocus: false });
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const p = data.payment;
  const r = p.receipt as Receipt;
  const closed = p.currentOutstanding === 0;
  const fresh = Date.now() - new Date(p.paidAt).getTime() < 5 * 60 * 1000;

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginVertical: spacing.lg }}>
        <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon source="check-bold" size={40} color={colors.success} />
        </View>
        <Text variant="headlineSmall" style={{ fontWeight: '800', marginTop: spacing.md }}>{inr(p.amount)}</Text>
        <Text style={{ color: colors.muted }}>{fresh ? 'Payment recorded successfully' : 'Payment'} · {fmtDateTime(p.paidAt)}</Text>
        {closed ? <Text style={{ color: colors.success, fontWeight: '700', marginTop: 4 }}>Loan fully paid and closed</Text> : null}
      </View>
      <Card>
        <KV label="Receipt number" value={r?.receiptNumber ?? p.receiptNumber ?? '-'} bold />
        <KV label="Payment ID" value={p.paymentId} />
        <KV label="Borrower" value={`${p.borrower?.fullName} (${p.borrower?.borrowerId})`} />
        <KV label="Loan" value={p.loan?.loanId} />
        <KV label="Type" value={PAYMENT_TYPE_LABEL[p.type]} />
        <KV label="Method" value={METHOD_LABEL[p.method]} />
        {p.reference ? <KV label="Reference" value={p.reference} /> : null}
        <KV label="Instalments" value={p.allocations.map((a) => `#${a.number}`).join(', ') || '-'} />
        <KV label="Towards principal / interest" value={`${inr(p.principalComponent)} / ${inr(p.interestComponent)}`} />
        {p.lateFeeComponent ? <KV label="Late fee" value={inr(p.lateFeeComponent)} /> : null}
        <KV label="Previous outstanding" value={inr(p.previousOutstanding)} />
        <KV label="Current outstanding" value={inr(p.currentOutstanding)} bold valueColor={closed ? colors.success : undefined} />
        <KV label="Received by" value={p.receivedBy?.name ?? '-'} />
      </Card>
      {r ? (
        <Row>
          <Button mode="contained" icon="share-variant" style={{ flex: 1 }} onPress={() => downloadAndShare(`/receipts/${r._id}/pdf`, `${r.receiptNumber}.pdf`)}>Share / save</Button>
          <Button mode="outlined" icon="printer" style={{ flex: 1 }} onPress={() => downloadAndPrint(`/receipts/${r._id}/pdf`, `${r.receiptNumber}.pdf`)}>Print</Button>
        </Row>
      ) : null}
      <Button mode="text" style={{ marginTop: spacing.md }} onPress={() => navigation.navigate('LoanDetail', { id: p.loan?._id })}>View loan</Button>
      <Button mode="text" onPress={() => navigation.navigate('Tabs', { screen: 'Collections' } as never)}>Back to collections</Button>
    </Screen>
  );
}

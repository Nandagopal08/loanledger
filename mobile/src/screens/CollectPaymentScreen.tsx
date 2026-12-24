import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text, Button, Switch, ActivityIndicator } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import { api, ApiError } from '../api/client';
import { useApi } from '../hooks/useApi';
import { Screen, Card, Field, ChoiceChips, KV, SectionTitle, Loading, ErrorState, ErrorBanner, StatusChip, Row, confirm } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, fmtDate, isRupeeAmount, rupeesToPaise, paiseToInput, INST_STATUS_LABEL, METHOD_LABEL } from '../utils/format';
import type { Borrower, Instalment, Loan, Payment, PaymentMethod } from '../api/types';
import type { ScreenProps } from '../navigation/types';

interface Due {
  loan: Loan;
  instalments: Instalment[];
  amountDue: number;
  outstanding: number;
}
interface Quote {
  amount: number;
  principal: number;
  interest: number;
  lateFee: number;
  interestWaived: number;
  outstanding: number;
}

export default function CollectPaymentScreen({ route, navigation }: ScreenProps<'CollectPayment'>) {
  const { loanId } = route.params;
  const { data, error, loading, reload } = useApi(() => api.get<Due>(`/payments/due/${loanId}`), [loanId], { reloadOnFocus: false });
  const [settle, setSettle] = useState(!!route.params.settlement);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  // One key per intended payment: retries after a network error reuse it, so the server never records twice.
  const keyRef = useRef(Crypto.randomUUID());

  useEffect(() => {
    if (!data) return;
    if (!settle) {
      setQuote(null);
      const suggested = data.amountDue > 0 ? data.amountDue : data.instalments[0]?.remaining ?? 0;
      setAmount(suggested ? paiseToInput(suggested) : '');
      return;
    }
    api.get<Quote>(`/loans/${loanId}/settlement-quote`).then((q) => {
      setQuote(q);
      setAmount(paiseToInput(q.amount));
    }).catch((e) => setErr(e.message));
  }, [settle, data, loanId]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const { loan, instalments, amountDue, outstanding } = data!;
  const b = loan.borrower as Borrower;
  const needsRef = method === 'UPI' || method === 'BANK_TRANSFER' || method === 'CHEQUE';

  const submit = async (confirmDuplicate = false) => {
    setErr(null);
    const fe: Record<string, string> = {};
    if (!isRupeeAmount(amount)) fe.amount = 'Enter a valid amount';
    else if (rupeesToPaise(amount) > outstanding) fe.amount = `Cannot exceed outstanding ${inr(outstanding)}`;
    if (needsRef && !reference.trim()) fe.reference = 'Reference is required for this method';
    setFieldErr(fe);
    if (Object.keys(fe).length) return;
    const paise = rupeesToPaise(amount);
    if (!confirmDuplicate && !(await confirm('Confirm payment', `Record ${inr(paise)} by ${METHOD_LABEL[method]} from ${b.fullName} on ${loan.loanId}?${settle ? '\n\nThis closes the loan (early settlement).' : ''}`, 'Record payment'))) return;
    setBusy(true);
    try {
      const r = await api.post<{ payment: Payment; duplicate: boolean }>('/payments', {
        loanId: loan._id,
        amount,
        method,
        reference: reference.trim() || undefined,
        remarks: remarks.trim() || undefined,
        idempotencyKey: keyRef.current,
        mode: settle ? 'SETTLEMENT' : 'AUTO',
        confirmDuplicate,
      });
      keyRef.current = Crypto.randomUUID();
      navigation.replace('PaymentSuccess', { paymentId: r.payment._id });
    } catch (e) {
      const ae = e as ApiError;
      if (ae.status === 409 && ae.details?.code === 'POSSIBLE_DUPLICATE') {
        if (await confirm('Possible duplicate', `${ae.message}`, 'Record anyway', true)) {
          keyRef.current = Crypto.randomUUID();
          setBusy(false);
          return submit(true);
        }
      } else if (ae.status === 409 && ae.details?.code === 'QUOTE_CHANGED') {
        setQuote({ ...ae.details.quote, outstanding });
        setAmount(paiseToInput(ae.details.quote.amount));
        setErr('The settlement amount changed. Review the new amount and submit again.');
      } else {
        setFieldErr(ae.fieldErrors());
        setErr(ae.status === 0 ? `${ae.message} Your payment was NOT confirmed. Submitting again is safe; it will not be recorded twice.` : ae.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card>
        <Text variant="titleMedium" style={{ fontWeight: '800' }}>{b.fullName}</Text>
        <Text style={{ color: colors.muted }}>{loan.loanId} · {b.mobile}</Text>
        <Row style={{ marginTop: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Due now</Text>
            <Text style={{ fontWeight: '800', fontSize: 18, color: amountDue ? colors.danger : colors.success }}>{inr(amountDue)}</Text>
          </View>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Total outstanding</Text>
            <Text style={{ fontWeight: '800', fontSize: 18 }}>{inr(outstanding)}</Text>
          </View>
        </Row>
      </Card>

      <SectionTitle>Pending instalments</SectionTitle>
      <Card style={{ padding: 0 }}>
        {instalments.slice(0, 6).map((i, idx) => (
          <Row key={i._id} style={{ padding: spacing.md, backgroundColor: idx % 2 ? colors.greySoft : '#fff' }}>
            <Text style={{ width: 28, color: colors.muted }}>#{i.number}</Text>
            <Text style={{ flex: 1 }}>{fmtDate(i.dueDate)}</Text>
            <Text style={{ fontWeight: '700', marginRight: 8 }}>{inr(i.remaining)}</Text>
            <StatusChip status={i.status} label={INST_STATUS_LABEL[i.status]} />
          </Row>
        ))}
        {instalments.length > 6 ? <Text style={{ padding: spacing.md, color: colors.muted, fontSize: 12 }}>+ {instalments.length - 6} more instalments</Text> : null}
      </Card>

      <SectionTitle>Payment</SectionTitle>
      <ErrorBanner message={err} />
      <Card>
        <Row style={{ justifyContent: 'space-between', marginBottom: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700' }}>Full settlement (early closure)</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Pays off the loan. Future interest is waived.</Text>
          </View>
          <Switch value={settle} onValueChange={setSettle} />
        </Row>
        {settle ? (
          quote ? (
            <View style={{ backgroundColor: colors.primarySoft, borderRadius: 10, padding: spacing.md, marginBottom: spacing.md }}>
              <KV label="Principal" value={inr(quote.principal)} />
              <KV label="Interest due / accrued" value={inr(quote.interest)} />
              {quote.lateFee ? <KV label="Late fees" value={inr(quote.lateFee)} /> : null}
              <KV label="Interest waived" value={`- ${inr(quote.interestWaived)}`} valueColor={colors.success} />
              <KV label="Settlement amount" value={inr(quote.amount)} bold />
            </View>
          ) : (
            <ActivityIndicator style={{ marginBottom: spacing.md }} />
          )
        ) : (
          <Row style={{ marginBottom: spacing.sm, flexWrap: 'wrap' }}>
            {amountDue > 0 ? <Button compact mode="outlined" onPress={() => setAmount(paiseToInput(amountDue))}>Due {inr(amountDue, { decimals: false })}</Button> : null}
            {instalments[0] ? <Button compact mode="outlined" onPress={() => setAmount(paiseToInput(instalments[0].remaining))}>Next EMI</Button> : null}
          </Row>
        )}
        <Field label="Amount received (₹)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" error={fieldErr.amount} editable={!settle} />
        {!settle && isRupeeAmount(amount) ? (
          <Text style={{ color: colors.muted, fontSize: 12, marginBottom: spacing.sm }}>
            {rupeesToPaise(amount) < (amountDue || instalments[0]?.remaining || 0) ? 'Partial payment: the instalment stays partly paid.' : rupeesToPaise(amount) > (amountDue || instalments[0]?.remaining || 0) ? 'Advance payment: the extra covers upcoming instalments, oldest first.' : 'Pays the amount currently due.'}
          </Text>
        ) : null}
        <ChoiceChips label="Method" value={method} onChange={setMethod} options={(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((m) => ({ value: m, label: METHOD_LABEL[m] }))} />
        <Field label={needsRef ? 'Transaction reference *' : 'Transaction reference'} value={reference} onChangeText={setReference} error={fieldErr.reference} placeholder={method === 'UPI' ? 'UPI ref / UTR' : method === 'CHEQUE' ? 'Cheque number' : ''} autoCapitalize="characters" />
        <Field label="Remarks" value={remarks} onChangeText={setRemarks} />
      </Card>
      <Button mode="contained" icon="check" onPress={() => submit(false)} loading={busy} disabled={busy || (settle && !quote)} contentStyle={{ height: 52 }} buttonColor={colors.success}>
        Record {isRupeeAmount(amount) ? inr(rupeesToPaise(amount)) : 'payment'}
      </Button>
    </Screen>
  );
}

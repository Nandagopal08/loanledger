import React, { useEffect, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Text, Searchbar, ActivityIndicator } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, ErrorBanner, Loading, SectionTitle, Row } from '../components/ui';
import { StaffPicker } from '../components/StaffPicker';
import { TermsForm, ResultSummary, DEFAULT_TERMS, termsPayload, localTermErrors } from './CalculatorScreen';
import { useAuth } from '../auth/AuthContext';
import { useDebounced } from '../hooks/useApi';
import { colors, spacing } from '../theme';
import { paiseToInput } from '../utils/format';
import type { Borrower, CalcResult, Loan, Paged } from '../api/types';
import type { ScreenProps, TermsDraft } from '../navigation/types';

export default function LoanFormScreen({ route, navigation }: ScreenProps<'LoanForm'>) {
  const editId = route.params?.id;
  const { isAdmin } = useAuth();
  const [terms, setTerms] = useState<TermsDraft>({ ...DEFAULT_TERMS, ...(route.params?.terms ?? {}) });
  const [borrower, setBorrower] = useState<Borrower | null>(null);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Borrower[]>([]);
  const [staffId, setStaffId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [preview, setPreview] = useState<CalcResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!editId || !!route.params?.borrowerId);
  const q = useDebounced(search, 300);
  const debTerms = useDebounced(terms, 400);

  useLayoutEffect(() => navigation.setOptions({ title: editId ? 'Edit loan' : 'New loan' }), [navigation, editId]);

  useEffect(() => {
    (async () => {
      try {
        if (editId) {
          const { loan } = await api.get<{ loan: Loan }>(`/loans/${editId}`);
          setTerms({ principal: paiseToInput(loan.principal), annualRatePercent: String(loan.annualRatePercent), interestType: loan.interestType, frequency: loan.frequency, duration: String(loan.duration), durationUnit: loan.durationUnit, startDate: loan.startDate, firstEmiDate: loan.firstEmiDate, processingFee: loan.processingFee ? paiseToInput(loan.processingFee) : '' });
          setBorrower(loan.borrower as Borrower);
          setRemarks(loan.remarks ?? '');
          setStaffId(typeof loan.assignedStaff === 'object' ? loan.assignedStaff._id : loan.assignedStaff ?? '');
        } else if (route.params?.borrowerId) {
          const { borrower: b } = await api.get<{ borrower: Borrower }>(`/borrowers/${route.params.borrowerId}`);
          setBorrower(b);
          setStaffId(typeof b.assignedStaff === 'object' ? b.assignedStaff._id : b.assignedStaff ?? '');
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [editId, route.params?.borrowerId]);

  useEffect(() => {
    if (borrower || !q.trim()) return setMatches([]);
    api.get<Paged<Borrower>>('/borrowers', { search: q, limit: 8 }).then((r) => setMatches(r.items)).catch(() => {});
  }, [q, borrower]);

  useEffect(() => {
    if (Object.keys(localTermErrors(debTerms)).length) return setPreview(null);
    api.post<CalcResult>('/loans/calculate', termsPayload(debTerms)).then((r) => { setPreview(r); setErrors({}); }).catch((e: ApiError) => { setPreview(null); setErrors(e.fieldErrors()); });
  }, [debTerms]);

  const save = async () => {
    if (!borrower) return setError('Select a borrower');
    const le = localTermErrors(terms);
    if (Object.keys(le).length) return setErrors(le);
    setBusy(true);
    setError(null);
    try {
      const body = { ...termsPayload(terms), remarks, ...(isAdmin && staffId ? { assignedStaff: staffId } : {}) };
      const r = editId ? await api.patch<{ loan: Loan }>(`/loans/${editId}`, body) : await api.post<{ loan: Loan }>('/loans', { ...body, borrowerId: borrower._id });
      navigation.replace('LoanDetail', { id: r.loan._id });
    } catch (e) {
      const ae = e as ApiError;
      setErrors(ae.fieldErrors());
      setError(ae.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  return (
    <Screen>
      <ErrorBanner message={error} />
      <SectionTitle>Borrower</SectionTitle>
      <Card>
        {borrower ? (
          <Row style={{ justifyContent: 'space-between' }}>
            <View>
              <Text style={{ fontWeight: '700' }}>{borrower.fullName}</Text>
              <Text style={{ color: colors.muted }}>{borrower.borrowerId} · {borrower.mobile}</Text>
            </View>
            {!editId ? <Button compact onPress={() => setBorrower(null)}>Change</Button> : null}
          </Row>
        ) : (
          <>
            <Searchbar placeholder="Search borrower" value={search} onChangeText={setSearch} style={{ backgroundColor: colors.greySoft }} />
            {matches.map((m) => (
              <Button key={m._id} mode="text" contentStyle={{ justifyContent: 'flex-start' }} onPress={() => { setBorrower(m); setStaffId(typeof m.assignedStaff === 'object' ? m.assignedStaff._id : (m.assignedStaff as string) ?? ''); }}>
                {m.fullName} · {m.borrowerId} · {m.mobile}
              </Button>
            ))}
            <Button icon="account-plus" onPress={() => navigation.navigate('BorrowerForm')} style={{ marginTop: spacing.sm }}>Register a new borrower</Button>
          </>
        )}
      </Card>
      <SectionTitle>Loan terms</SectionTitle>
      <Card>
        <TermsForm value={terms} onChange={setTerms} errors={errors} />
      </Card>
      {isAdmin ? <Card><StaffPicker value={staffId} onChange={setStaffId} /></Card> : null}
      <Card>
        <Field label="Remarks" value={remarks} onChangeText={setRemarks} multiline />
      </Card>
      <SectionTitle>Calculated</SectionTitle>
      <Card>{preview ? <ResultSummary r={preview} /> : <ActivityIndicator />}</Card>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: spacing.md }}>The loan is saved as "Pending approval". The repayment schedule is generated when an admin approves it.</Text>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy || !preview} contentStyle={{ height: 48 }}>
        {editId ? 'Save changes' : 'Create loan'}
      </Button>
    </Screen>
  );
}

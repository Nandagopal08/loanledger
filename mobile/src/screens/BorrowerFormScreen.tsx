import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Button, Text } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, DateField, ChoiceChips, ErrorBanner, Loading, Row, SectionTitle } from '../components/ui';
import { StaffPicker } from '../components/StaffPicker';
import { useAuth } from '../auth/AuthContext';
import { colors, spacing } from '../theme';
import { todayISO } from '../utils/format';
import type { Borrower } from '../api/types';
import type { ScreenProps } from '../navigation/types';

const DOCS = [
  { value: '', label: 'None' },
  { value: 'AADHAAR', label: 'Aadhaar' },
  { value: 'PAN', label: 'PAN' },
  { value: 'VOTER_ID', label: 'Voter ID' },
  { value: 'DRIVING_LICENCE', label: 'Driving licence' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'OTHER', label: 'Other' },
];

export default function BorrowerFormScreen({ route, navigation }: ScreenProps<'BorrowerForm'>) {
  const id = route.params?.id;
  const { isAdmin } = useAuth();
  const [f, setF] = useState({ fullName: '', mobile: '', altMobile: '', email: '', address: '', city: '', state: '', pincode: '', notes: '', registrationDate: todayISO(), docType: '', docNumber: '', assignedStaff: '' });
  const [existingDoc, setExistingDoc] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!id);

  useLayoutEffect(() => navigation.setOptions({ title: id ? 'Edit borrower' : 'New borrower' }), [navigation, id]);
  useEffect(() => {
    if (!id) return;
    api.get<{ borrower: Borrower }>(`/borrowers/${id}`).then(({ borrower: b }) => {
      setF((p) => ({ ...p, fullName: b.fullName, mobile: b.mobile, altMobile: b.altMobile ?? '', email: b.email ?? '', address: b.address ?? '', city: b.city ?? '', state: b.state ?? '', pincode: b.pincode ?? '', notes: b.notes ?? '', registrationDate: b.registrationDate, assignedStaff: typeof b.assignedStaff === 'object' ? b.assignedStaff._id : b.assignedStaff ?? '' }));
      if (b.idDocument?.docType) setExistingDoc(`${b.idDocument.docType} ending ${b.idDocument.last4}`);
      setLoading(false);
    }).catch((e) => { setError(e.message); setLoading(false); });
  }, [id]);

  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const save = async () => {
    const e: Record<string, string> = {};
    if (f.fullName.trim().length < 2) e.fullName = 'Enter the full name';
    if (!/^[6-9]\d{9}$/.test(f.mobile)) e.mobile = '10-digit mobile starting 6-9';
    if (f.altMobile && !/^[6-9]\d{9}$/.test(f.altMobile)) e.altMobile = 'Invalid mobile';
    if (f.pincode && !/^\d{6}$/.test(f.pincode)) e.pincode = '6 digits';
    if (f.docType && f.docNumber.replace(/\s/g, '').length < 4) e.docNumber = 'Enter at least 4 characters';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { fullName: f.fullName.trim(), mobile: f.mobile, altMobile: f.altMobile, email: f.email.trim(), address: f.address.trim(), city: f.city.trim(), state: f.state.trim(), pincode: f.pincode, notes: f.notes, registrationDate: f.registrationDate };
    if (f.docType && f.docNumber) body.idDocument = { type: f.docType, number: f.docNumber };
    if (isAdmin && f.assignedStaff) body.assignedStaff = f.assignedStaff;
    try {
      const r = id ? await api.patch<{ borrower: Borrower }>(`/borrowers/${id}`, body) : await api.post<{ borrower: Borrower }>('/borrowers', body);
      if (id) navigation.goBack();
      else navigation.replace('BorrowerDetail', { id: r.borrower._id });
    } catch (err) {
      const ae = err as ApiError;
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
      <Card>
        <Field label="Full name *" value={f.fullName} onChangeText={set('fullName')} error={errors.fullName} />
        <Row>
          <Field label="Mobile *" value={f.mobile} onChangeText={(v) => set('mobile')(v.replace(/\D/g, '').slice(0, 10))} keyboardType="phone-pad" error={errors.mobile} style={{ flex: 1 }} />
        </Row>
        <Field label="Alternate mobile" value={f.altMobile} onChangeText={(v) => set('altMobile')(v.replace(/\D/g, '').slice(0, 10))} keyboardType="phone-pad" error={errors.altMobile} />
        <Field label="Email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
        <DateField label="Registration date" value={f.registrationDate} onChange={(v) => set('registrationDate')(v ?? todayISO())} />
      </Card>
      <SectionTitle>Address</SectionTitle>
      <Card>
        <Field label="Address" value={f.address} onChangeText={set('address')} multiline />
        <Field label="City" value={f.city} onChangeText={set('city')} />
        <Field label="State" value={f.state} onChangeText={set('state')} />
        <Field label="PIN code" value={f.pincode} onChangeText={(v) => set('pincode')(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" error={errors.pincode} />
      </Card>
      <SectionTitle>Identity document (optional)</SectionTitle>
      <Card>
        <Text style={{ color: colors.muted, marginBottom: spacing.sm, fontSize: 12 }}>Only the document type and last 4 characters are stored. The full number never leaves this form.</Text>
        {existingDoc ? <Text style={{ marginBottom: spacing.sm }}>On file: {existingDoc}</Text> : null}
        <ChoiceChips value={f.docType} onChange={set('docType')} options={DOCS} scroll />
        {f.docType ? <Field label="Document number" value={f.docNumber} onChangeText={set('docNumber')} autoCapitalize="characters" error={errors.docNumber} /> : null}
      </Card>
      {isAdmin ? (
        <Card>
          <StaffPicker value={f.assignedStaff} onChange={set('assignedStaff')} />
        </Card>
      ) : null}
      <Card>
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline />
      </Card>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy} contentStyle={{ height: 48 }}>
        {id ? 'Save changes' : 'Register borrower'}
      </Button>
    </Screen>
  );
}

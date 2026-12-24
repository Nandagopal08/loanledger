import React, { useEffect, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Switch, Text } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, ChoiceChips, ErrorBanner, Loading, Row } from '../components/ui';
import { spacing, colors } from '../theme';
import type { User } from '../api/types';
import type { ScreenProps } from '../navigation/types';

export default function StaffFormScreen({ route, navigation }: ScreenProps<'StaffForm'>) {
  const id = route.params?.id;
  const [f, setF] = useState({ name: '', email: '', phone: '', role: 'STAFF' as 'STAFF' | 'ADMIN', canCreateLoans: false, password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!id);
  useLayoutEffect(() => navigation.setOptions({ title: id ? 'Edit staff' : 'New staff member' }), [navigation, id]);
  useEffect(() => {
    if (!id) return;
    api.get<{ user: User }>(`/staff/${id}`).then(({ user }) => {
      setF({ name: user.name, email: user.email, phone: user.phone ?? '', role: user.role, canCreateLoans: user.permissions.canCreateLoans, password: '' });
      setLoading(false);
    }).catch((e) => { setError(e.message); setLoading(false); });
  }, [id]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { name: f.name.trim(), email: f.email.trim(), role: f.role, canCreateLoans: f.canCreateLoans, ...(f.phone ? { phone: f.phone } : {}) };
      if (id) await api.patch(`/staff/${id}`, body);
      else await api.post('/staff', { ...body, password: f.password });
      navigation.goBack();
    } catch (e) {
      setErrors((e as ApiError).fieldErrors());
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  return (
    <Screen>
      <ErrorBanner message={error} />
      <Card>
        <Field label="Full name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} error={errors.name} />
        <Field label="Email (login)" value={f.email} onChangeText={(v) => setF({ ...f, email: v })} autoCapitalize="none" keyboardType="email-address" error={errors.email} />
        <Field label="Mobile" value={f.phone} onChangeText={(v) => setF({ ...f, phone: v.replace(/\D/g, '').slice(0, 10) })} keyboardType="phone-pad" error={errors.phone} />
        <ChoiceChips label="Role" value={f.role} onChange={(v) => setF({ ...f, role: v })} options={[{ value: 'STAFF', label: 'Staff' }, { value: 'ADMIN', label: 'Admin' }]} />
        {f.role === 'STAFF' ? (
          <Row style={{ justifyContent: 'space-between', marginVertical: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600' }}>Can create loans</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Loans still need admin approval</Text>
            </View>
            <Switch value={f.canCreateLoans} onValueChange={(v) => setF({ ...f, canCreateLoans: v })} />
          </Row>
        ) : null}
        {!id ? <Field label="Temporary password" value={f.password} onChangeText={(v) => setF({ ...f, password: v })} secureTextEntry error={errors.password} /> : null}
        {!id ? <Text style={{ color: colors.muted, fontSize: 12 }}>At least 8 characters with a letter and a number. The staff member is asked to change it.</Text> : null}
      </Card>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy} contentStyle={{ height: 48 }}>{id ? 'Save' : 'Create account'}</Button>
    </Screen>
  );
}

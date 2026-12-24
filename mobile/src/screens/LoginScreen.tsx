import React, { useEffect, useState } from 'react';
import { View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { Text, Button, TextInput } from 'react-native-paper';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../api/client';
import { API_URL } from '../api/config';
import { colors, spacing, radius } from '../theme';
import { ErrorBanner, Field } from '../components/ui';
import { Logo } from '../components/Logo';

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsAdmin, setNeedsAdmin] = useState(false);

  useEffect(() => {
    api.get<{ needsAdmin: boolean }>('/auth/bootstrap-status').then((r) => setNeedsAdmin(r.needsAdmin)).catch(() => {});
  }, []);

  const submit = async () => {
    setError(null);
    if (!email.trim() || !password) return setError('Enter your email and password');
    setBusy(true);
    try {
      if (needsAdmin) {
        await api.post('/auth/register', { name: name.trim(), email: email.trim(), password });
      }
      await login(email.trim().toLowerCase(), password);
    } catch (e) {
      const err = e as ApiError;
      const fields = err.fieldErrors?.() ?? {};
      setError(Object.values(fields)[0] ?? err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.navy }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
        <View style={st.brand}>
          <Logo size={64} />
          <Text variant="headlineMedium" style={st.title}>
            LoanLedger
          </Text>
          <Text style={{ color: '#C7D2FE' }}>Loans, EMIs and collections in one place</Text>
        </View>
        <View style={st.card}>
          <Text variant="titleLarge" style={{ fontWeight: '700', color: colors.navy, marginBottom: spacing.md }}>
            {needsAdmin ? 'Create the admin account' : 'Sign in'}
          </Text>
          {needsAdmin ? <Text style={{ color: colors.muted, marginBottom: spacing.md }}>No users exist yet. This first account becomes the administrator.</Text> : null}
          <ErrorBanner message={error} />
          {needsAdmin ? <Field label="Full name" value={name} onChangeText={setName} /> : null}
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" left={<TextInput.Icon icon="email-outline" />} />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!show}
            autoComplete="password"
            left={<TextInput.Icon icon="lock-outline" />}
            right={<TextInput.Icon icon={show ? 'eye-off' : 'eye'} onPress={() => setShow(!show)} />}
            onSubmitEditing={submit}
          />
          <Button mode="contained" onPress={submit} loading={busy} disabled={busy} style={{ marginTop: spacing.sm, borderRadius: radius.md }} contentStyle={{ height: 48 }}>
            {needsAdmin ? 'Create admin & sign in' : 'Sign in'}
          </Button>
          <Text style={st.server}>Server: {API_URL}</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  wrap: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl },
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  title: { color: '#fff', fontWeight: '800', marginTop: spacing.md },
  card: { backgroundColor: '#fff', borderRadius: radius.lg, padding: spacing.xl, width: '100%', maxWidth: 440, alignSelf: 'center' },
  server: { color: colors.muted, fontSize: 11, textAlign: 'center', marginTop: spacing.lg },
});

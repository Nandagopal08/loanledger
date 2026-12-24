import React, { useState } from 'react';
import { Alert } from '../utils/alert';
import { Button, Text } from 'react-native-paper';
import { api, ApiError } from '../api/client';
import { Screen, Card, Field, ErrorBanner } from '../components/ui';
import { colors } from '../theme';
import type { ScreenProps } from '../navigation/types';
import { useAuth } from '../auth/AuthContext';

export default function ChangePasswordScreen({ navigation }: ScreenProps<'ChangePassword'>) {
  const { refresh } = useAuth();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (next !== again) return setError('New passwords do not match');
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/change-password', { currentPassword: cur, newPassword: next });
      await refresh();
      Alert.alert('Password changed', 'Other devices have been signed out.');
      navigation.goBack();
    } catch (e) {
      const ae = e as ApiError;
      setError(Object.values(ae.fieldErrors())[0] ?? ae.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen>
      <ErrorBanner message={error} />
      <Card>
        <Field label="Current password" value={cur} onChangeText={setCur} secureTextEntry />
        <Field label="New password" value={next} onChangeText={setNext} secureTextEntry />
        <Field label="Repeat new password" value={again} onChangeText={setAgain} secureTextEntry />
        <Text style={{ color: colors.muted, fontSize: 12 }}>At least 8 characters with a letter and a number.</Text>
      </Card>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy || !cur || !next}>Change password</Button>
    </Screen>
  );
}

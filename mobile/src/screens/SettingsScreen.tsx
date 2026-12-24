import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Alert } from '../utils/alert';
import { Text, List, Switch } from 'react-native-paper';
import { api } from '../api/client';
import { API_URL } from '../api/config';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, SectionTitle, KV } from '../components/ui';
import { registerForPush, unregisterPush, isPushPreferred, setPushPreferred } from '../notifications/push';
import { colors } from '../theme';
import type { ScreenProps } from '../navigation/types';
import Constants from 'expo-constants';

const PREFS: Array<{ key: string; label: string }> = [
  { key: 'upcoming', label: 'Upcoming & due EMIs' },
  { key: 'overdue', label: 'Overdue alerts' },
  { key: 'payments', label: 'Payments received' },
  { key: 'approvals', label: 'Loan approvals' },
];

export default function SettingsScreen({ navigation }: ScreenProps<'Settings'>) {
  const { user, isAdmin, refresh } = useAuth();
  const [devicePush, setDevicePush] = useState(true);
  const [prefs, setPrefs] = useState<Record<string, boolean>>(user?.notificationPrefs ?? {});
  useEffect(() => {
    isPushPreferred().then(setDevicePush);
  }, []);

  const toggleDevice = async (v: boolean) => {
    setDevicePush(v);
    await setPushPreferred(v);
    if (v) {
      const r = await registerForPush();
      if (!r.ok) Alert.alert('Push not enabled', r.reason);
    } else {
      await unregisterPush();
    }
  };
  const togglePref = async (key: string, v: boolean) => {
    const next = { ...prefs, [key]: v };
    setPrefs(next);
    try {
      await api.put('/notifications/preferences', { [key]: v });
      await refresh();
    } catch (e) {
      setPrefs(prefs);
      Alert.alert('Not saved', (e as Error).message);
    }
  };

  return (
    <Screen>
      <SectionTitle>Account</SectionTitle>
      <Card style={{ padding: 0 }}>
        <List.Item title={user?.name} description={`${user?.email} · ${user?.employeeCode}`} left={(p) => <List.Icon {...p} icon="account-circle-outline" />} />
        <List.Item title="Change password" left={(p) => <List.Icon {...p} icon="lock-outline" />} right={(p) => <List.Icon {...p} icon="chevron-right" />} onPress={() => navigation.navigate('ChangePassword')} />
        {isAdmin ? <List.Item title="App settings" description="Organisation, interest conventions, late fees, reminders" left={(p) => <List.Icon {...p} icon="tune" />} right={(p) => <List.Icon {...p} icon="chevron-right" />} onPress={() => navigation.navigate('AppSettings')} /> : null}
      </Card>
      <SectionTitle>Notifications</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600' }}>Push notifications on this device</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Asks Android for permission. Needs an installed build (not Expo Go).</Text>
          </View>
          <Switch value={devicePush} onValueChange={toggleDevice} />
        </View>
        {PREFS.map((p) => (
          <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
            <Text>{p.label}</Text>
            <Switch value={prefs[p.key] !== false} onValueChange={(v) => togglePref(p.key, v)} />
          </View>
        ))}
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 12 }}>In-app notifications are always kept in the Notifications list.</Text>
      </Card>
      <SectionTitle>About</SectionTitle>
      <Card>
        <KV label="App" value={`LoanLedger ${Constants.expoConfig?.version ?? ''}`} />
        <KV label="Server" value={API_URL} />
        <KV label="Currency" value="Indian Rupee (₹)" />
      </Card>
    </Screen>
  );
}

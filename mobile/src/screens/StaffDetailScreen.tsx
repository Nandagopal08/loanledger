import React, { useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { Alert } from '../utils/alert';
import { Text, Button, IconButton, Portal, Dialog, TextInput } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { Screen, Card, KV, SectionTitle, Loading, ErrorState, StatCard, StatusChip, Row, confirm, s } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, inrShort, fmtDateTime } from '../utils/format';
import type { User } from '../api/types';
import type { ScreenProps } from '../navigation/types';

export default function StaffDetailScreen({ route, navigation }: ScreenProps<'StaffDetail'>) {
  const { id } = route.params;
  const { data, error, loading, refreshing, refresh, reload } = useApi(() => api.get<{ user: User; performance: any; activity: any[] }>(`/staff/${id}`), [id]);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState('');
  useLayoutEffect(() => navigation.setOptions({ headerRight: () => <IconButton icon="pencil" iconColor="#fff" onPress={() => navigation.navigate('StaffForm', { id })} /> }), [navigation, id]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const { user: u, performance: p, activity } = data!;

  const toggle = async () => {
    if (!(await confirm(u.active ? 'Deactivate account' : 'Activate account', u.active ? `${u.name} will be signed out everywhere and cannot sign in. Their records are kept.` : `Allow ${u.name} to sign in again?`, u.active ? 'Deactivate' : 'Activate', u.active))) return;
    try {
      await api.patch(`/staff/${id}`, { active: !u.active });
      reload();
    } catch (e) {
      Alert.alert('Failed', (e as Error).message);
    }
  };
  const resetPw = async () => {
    setPwOpen(false);
    try {
      await api.post(`/staff/${id}/reset-password`, { newPassword: pw });
      Alert.alert('Password reset', `${u.name}'s sessions were ended. Share the new temporary password with them securely; they will be asked to change it.`);
    } catch (e) {
      Alert.alert('Reset failed', (e as Error).message);
    } finally {
      setPw('');
    }
  };

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text variant="titleLarge" style={{ fontWeight: '800' }}>{u.name}</Text>
            <Text style={{ color: colors.muted }}>{u.employeeCode} · {u.email}{u.phone ? ` · ${u.phone}` : ''}</Text>
          </View>
          <StatusChip label={u.active ? 'Active' : 'Inactive'} tone={u.active ? 'success' : 'neutral'} />
        </Row>
        <KV label="Role" value={u.role === 'ADMIN' ? 'Administrator' : 'Staff'} />
        <KV label="Can create loans" value={u.permissions.canCreateLoans ? 'Yes' : 'No'} />
        <KV label="Last sign-in" value={fmtDateTime(u.lastLoginAt)} />
      </Card>
      {p ? (
        <>
          <SectionTitle>Performance</SectionTitle>
          <View style={s.grid}>
            <StatCard label="Today" value={inrShort(p.todayCollection)} icon="calendar-today" tone="success" />
            <StatCard label="This month" value={inrShort(p.monthCollection)} icon="calendar-month" tone="success" />
            <StatCard label="Total collected" value={inrShort(p.totalCollected)} icon="cash-multiple" tone="success" hint={`${p.collectionCount} payments`} />
            <StatCard label="Borrowers" value={String(p.borrowers)} icon="account-group" tone="info" />
            <StatCard label="Active loans" value={String(p.activeLoans)} icon="file-document-outline" />
            <StatCard label="Pending (due now)" value={inrShort(p.pendingCollections)} icon="clock-outline" tone="warning" />
            <StatCard label="Overdue" value={inrShort(p.overdueCollections)} icon="alert-octagon-outline" tone="danger" />
            <StatCard label="Portfolio outstanding" value={inrShort(p.outstanding)} icon="scale-balance" tone="warning" />
          </View>
        </>
      ) : null}
      <Row style={{ marginTop: spacing.md }}>
        <Button mode="outlined" icon="lock-reset" style={{ flex: 1 }} onPress={() => setPwOpen(true)}>Reset password</Button>
        <Button mode="outlined" icon={u.active ? 'account-off' : 'account-check'} textColor={u.active ? colors.danger : colors.success} style={{ flex: 1 }} onPress={toggle}>{u.active ? 'Deactivate' : 'Activate'}</Button>
      </Row>
      <Button mode="text" icon="account-arrow-right" onPress={() => navigation.navigate('Borrowers')}>Assign borrowers from borrower profiles</Button>
      <SectionTitle>Recent activity</SectionTitle>
      <Card>
        {activity.length === 0 ? <Text style={{ color: colors.muted }}>No activity yet.</Text> : null}
        {activity.map((a) => (
          <View key={a._id} style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text style={{ fontWeight: '600' }}>{a.action.replace(/_/g, ' ')}</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>{fmtDateTime(a.createdAt)}{a.entityCode ? ` · ${a.entityCode}` : ''}</Text>
            {a.summary ? <Text style={{ fontSize: 12 }}>{a.summary}</Text> : null}
          </View>
        ))}
      </Card>
      <Portal>
        <Dialog visible={pwOpen} onDismiss={() => setPwOpen(false)}>
          <Dialog.Title>Reset password</Dialog.Title>
          <Dialog.Content>
            <TextInput mode="outlined" label="New temporary password" value={pw} onChangeText={setPw} secureTextEntry />
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>8+ characters with a letter and a number. All their sessions end immediately.</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setPwOpen(false)}>Cancel</Button>
            <Button disabled={pw.length < 8} onPress={resetPw}>Reset</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

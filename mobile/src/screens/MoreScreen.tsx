import React from 'react';
import { View } from 'react-native';
import { Text, List, Avatar, Badge } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import { Screen, Card, confirm } from '../components/ui';
import { colors, spacing } from '../theme';
import type { RootStackParamList } from '../navigation/types';
import { useApi } from '../hooks/useApi';
import { api } from '../api/client';

type Item = { title: string; desc: string; icon: string; route: keyof RootStackParamList; admin?: boolean };

const ITEMS: Item[] = [
  { title: 'EMI calculator', desc: 'Flat & reducing, all 5 frequencies', icon: 'calculator-variant-outline', route: 'Calculator' },
  { title: 'Overdue', desc: 'Ageing buckets and follow-ups', icon: 'alert-octagon-outline', route: 'Overdue' },
  { title: 'Payment history', desc: 'All recorded collections', icon: 'history', route: 'Payments' },
  { title: 'Receipts', desc: 'Download, share or print receipts', icon: 'receipt', route: 'Receipts' },
  { title: 'Reports', desc: 'Collections, outstanding, PDF & Excel', icon: 'chart-box-outline', route: 'Reports' },
  { title: 'Staff', desc: 'Accounts, assignments, performance', icon: 'badge-account-horizontal-outline', route: 'Staff', admin: true },
  { title: 'Audit log', desc: 'Every financial and admin action', icon: 'shield-search', route: 'AuditLog', admin: true },
  { title: 'Settings', desc: 'Profile, password, notifications', icon: 'cog-outline', route: 'Settings' },
];

export default function MoreScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, isAdmin, logout } = useAuth();
  const unread = useApi(() => api.get<{ unread: number }>('/notifications', { limit: 1 }), []);
  return (
    <Screen>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.navy }}>
        <Avatar.Text size={48} label={(user?.name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()} style={{ backgroundColor: colors.primary }} />
        <View style={{ flex: 1 }}>
          <Text variant="titleMedium" style={{ color: '#fff', fontWeight: '700' }}>{user?.name}</Text>
          <Text style={{ color: '#C7D2FE' }}>{user?.role === 'ADMIN' ? 'Administrator' : 'Staff'} · {user?.employeeCode}</Text>
        </View>
      </Card>
      <Card style={{ padding: 0 }}>
        <List.Item
          title="Notifications"
          description="Reminders, approvals and payments"
          left={(p) => <List.Icon {...p} icon="bell-outline" color={colors.primary} />}
          right={() => (unread.data?.unread ? <Badge style={{ alignSelf: 'center' }}>{unread.data.unread}</Badge> : null)}
          onPress={() => nav.navigate('Notifications')}
        />
        {ITEMS.filter((i) => !i.admin || isAdmin).map((i) => (
          <List.Item key={i.route} title={i.title} description={i.desc} left={(p) => <List.Icon {...p} icon={i.icon} color={colors.primary} />} right={(p) => <List.Icon {...p} icon="chevron-right" />} onPress={() => nav.navigate(i.route as never)} />
        ))}
        <List.Item
          title="Sign out"
          titleStyle={{ color: colors.danger }}
          left={(p) => <List.Icon {...p} icon="logout" color={colors.danger} />}
          onPress={async () => {
            if (await confirm('Sign out', 'End this session on this device?', 'Sign out')) await logout();
          }}
        />
      </Card>
    </Screen>
  );
}

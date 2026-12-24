import React from 'react';
import { List } from 'react-native-paper';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { Screen, Card, Loading, ErrorState } from '../components/ui';
import { colors } from '../theme';
import type { ScreenProps } from '../navigation/types';

const ICONS: Record<string, string> = {
  'daily-collection': 'calendar-today',
  'weekly-collection': 'calendar-week',
  'monthly-collection': 'calendar-month',
  'yearly-collection': 'calendar-blank-multiple',
  borrowers: 'account-group',
  disbursements: 'bank-transfer-out',
  outstanding: 'scale-balance',
  overdue: 'alert-octagon',
  'staff-collection': 'account-tie',
  'interest-income': 'percent',
  'closed-loans': 'check-decagram',
  transactions: 'swap-horizontal',
};

export default function ReportsScreen({ navigation }: ScreenProps<'Reports'>) {
  const { data, error, loading, reload } = useApi(() => api.get<{ types: Array<{ key: string; title: string }> }>('/reports'), []);
  if (loading) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <Screen>
      <Card style={{ padding: 0 }}>
        {data!.types.map((t) => (
          <List.Item key={t.key} title={t.title} left={(p) => <List.Icon {...p} icon={ICONS[t.key] ?? 'file-chart'} color={colors.primary} />} right={(p) => <List.Icon {...p} icon="chevron-right" />} onPress={() => navigation.navigate('ReportView', { type: t.key, title: t.title })} />
        ))}
      </Card>
    </Screen>
  );
}

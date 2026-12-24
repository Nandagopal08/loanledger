import React from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Text, Button, Icon } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, Row } from '../components/ui';
import { colors, spacing } from '../theme';
import { fmtDateTime } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

const ICON: Record<string, string> = {
  EMI_UPCOMING: 'calendar-clock',
  EMI_DUE: 'calendar-alert',
  EMI_OVERDUE: 'alert-octagon',
  PAYMENT_RECEIVED: 'cash-check',
  LOAN_APPROVED: 'check-decagram',
  LOAN_PENDING_APPROVAL: 'file-clock',
  STAFF: 'bullhorn',
};

export default function NotificationsScreen({ navigation }: ScreenProps<'Notifications'>) {
  const list = usePaged<any>((page) => api.get<any>('/notifications', { page, limit: 30 }), []);
  const markAll = async () => {
    await api.post('/notifications/read', { all: true });
    list.refresh();
  };
  const open = async (n: any) => {
    if (!n.read) api.post('/notifications/read', { ids: [n._id] }).catch(() => {});
    if (n.data?.loanId) navigation.navigate('LoanDetail', { id: n.data.loanId });
    else if (n.data?.screen === 'Overdue') navigation.navigate('Overdue');
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(n) => n._id}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          ListHeaderComponent={list.meta.unread ? <Button onPress={markAll} style={{ alignSelf: 'flex-end' }}>Mark all read ({list.meta.unread})</Button> : undefined}
          ListEmptyComponent={<EmptyState icon="bell-outline" title="No notifications" message="EMI reminders, approvals and payments show up here." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: n }) => (
            <Card onPress={() => open(n)} style={{ paddingVertical: spacing.md, backgroundColor: n.read ? '#fff' : colors.primarySoft }}>
              <Row style={{ alignItems: 'flex-start' }}>
                <Icon source={ICON[n.type] ?? 'bell'} size={22} color={n.type === 'EMI_OVERDUE' ? colors.danger : colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: n.read ? '500' : '800' }}>{n.title}</Text>
                  <Text style={{ fontSize: 13 }}>{n.body}</Text>
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>{fmtDateTime(n.createdAt)}</Text>
                </View>
              </Row>
            </Card>
          )}
        />
      )}
    </View>
  );
}

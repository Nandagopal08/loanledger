import React, { useState } from 'react';
import { View, FlatList, RefreshControl, Linking } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Card, EmptyState, ErrorState, ListFooter, Loading, Row, StatusChip } from '../components/ui';
import { StaffPicker } from '../components/StaffPicker';
import { colors, spacing, toneColors } from '../theme';
import { inr, fmtDate } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

const BUCKETS = [
  { key: '1-7', label: '1–7 days', tone: 'warning' as const },
  { key: '8-15', label: '8–15 days', tone: 'warning' as const },
  { key: '16-30', label: '16–30 days', tone: 'danger' as const },
  { key: '30+', label: '30+ days', tone: 'danger' as const },
];

function reminderText(name: string, loanId: string, amount: number, since: string) {
  return `Dear ${name}, your EMI payment of ${inr(amount)} on loan ${loanId} is overdue since ${fmtDate(since)}. Please pay at the earliest. Thank you.`;
}

export default function OverdueScreen({ navigation }: ScreenProps<'Overdue'>) {
  const { isAdmin } = useAuth();
  const [bucket, setBucket] = useState<string>('');
  const [staffId, setStaffId] = useState('');
  const list = usePaged<any>((page) => api.get<any>('/reports/overdue-list', { page, limit: 20, bucket, staffId: staffId || undefined }), [bucket, staffId]);
  const buckets = list.meta.buckets as Record<string, { count: number; amount: number }> | undefined;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {BUCKETS.map((b) => {
            const t = toneColors(b.tone);
            const sel = bucket === b.key;
            return (
              <Card key={b.key} onPress={() => setBucket(sel ? '' : b.key)} style={{ minWidth: '47%', flex: 1, marginBottom: 0, padding: spacing.md, borderColor: sel ? t.fg : colors.border, borderWidth: sel ? 2 : 1, backgroundColor: sel ? t.bg : '#fff' }}>
                <Text style={{ color: t.fg, fontWeight: '700' }}>{b.label}</Text>
                <Text style={{ fontWeight: '800', fontSize: 16 }}>{inr(buckets?.[b.key]?.amount ?? 0, { decimals: false })}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{buckets?.[b.key]?.count ?? 0} loans</Text>
              </Card>
            );
          })}
        </View>
        {isAdmin ? <View style={{ marginTop: spacing.sm }}><StaffPicker label="Filter by staff" value={staffId} onChange={setStaffId} allowAll /></View> : null}
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(i) => String(i.loan._id)}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          ListHeaderComponent={<Text style={{ color: colors.muted, marginBottom: spacing.sm }}>{list.total} overdue loans · {inr(list.meta.totalAmount ?? 0)}{bucket ? ` in ${bucket} days` : ''}</Text>}
          ListEmptyComponent={<EmptyState icon="check-circle-outline" title="No overdue loans" message="Every instalment is up to date." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: o }) => (
            <Card style={{ paddingVertical: spacing.md }} onPress={() => navigation.navigate('LoanDetail', { id: o.loan._id })}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700' }}>{o.borrower?.fullName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{o.loan.loanId} · {o.overdueInstalments} instalment(s) · since {fmtDate(o.oldestDue)}{isAdmin && o.staff ? ` · ${o.staff.name}` : ''}</Text>
                  <Text style={{ fontSize: 12, marginTop: 2 }}>Pending {inr(o.pendingAmount, { decimals: false })}{o.lateFee ? ` · late fee ${inr(o.lateFee)}` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontWeight: '800', color: colors.danger }}>{inr(o.overdueAmount)}</Text>
                  <StatusChip label={`${o.overdueDays} days`} tone={o.overdueDays > 15 ? 'danger' : 'warning'} />
                </View>
              </Row>
              <Row style={{ marginTop: spacing.sm }}>
                <Button compact mode="contained" icon="cash-plus" onPress={() => navigation.navigate('CollectPayment', { loanId: o.loan._id })}>Collect</Button>
                <Button compact mode="outlined" icon="phone" onPress={() => Linking.openURL(`tel:${o.borrower?.mobile}`)}>Call</Button>
                <Button compact mode="outlined" icon="message-text-outline" onPress={() => Linking.openURL(`sms:${o.borrower?.mobile}?body=${encodeURIComponent(reminderText(o.borrower?.fullName, o.loan.loanId, o.overdueAmount, o.oldestDue))}`)}>Remind</Button>
              </Row>
            </Card>
          )}
        />
      )}
    </View>
  );
}

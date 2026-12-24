import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, Text } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged, useDebounced } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, ChoiceChips, Row, DateField } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, fmtDateTime, METHOD_LABEL, PAYMENT_TYPE_LABEL } from '../utils/format';
import type { Paged, Payment } from '../api/types';
import type { ScreenProps } from '../navigation/types';

export default function PaymentsScreen({ route, navigation }: ScreenProps<'Payments'>) {
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const q = useDebounced(search, 350);
  const list = usePaged<Payment>(
    (page) => api.get<Paged<Payment> & { totalAmount: number }>('/payments', { page, limit: 25, search: q, method, from, to, loanId: route.params?.loanId, borrowerId: route.params?.borrowerId }),
    [q, method, from, to, route.params?.loanId, route.params?.borrowerId],
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <Searchbar placeholder="Payment ID, receipt, borrower, loan" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <ChoiceChips value={method} onChange={setMethod} options={[{ value: '', label: 'All methods' }, ...Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }))]} scroll />
        <Row>
          <View style={{ flex: 1 }}><DateField label="From" value={from} onChange={setFrom} optional /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={to} onChange={setTo} optional /></View>
        </Row>
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(p) => p._id}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={<Text style={{ color: colors.muted, marginBottom: spacing.sm }}>{list.total} payments · {inr(list.meta.totalAmount ?? 0)}</Text>}
          ListEmptyComponent={<EmptyState icon="cash-remove" title="No payments" message="No payments match these filters." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: p }) => (
            <Card onPress={() => navigation.navigate('PaymentSuccess', { paymentId: p._id })} style={{ paddingVertical: spacing.md }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700' }}>{p.borrower?.fullName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{p.loan?.loanId} · {PAYMENT_TYPE_LABEL[p.type]} · {METHOD_LABEL[p.method]}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{fmtDateTime(p.paidAt)} · {p.receiptNumber} · {p.receivedBy?.name}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: colors.success }}>{inr(p.amount)}</Text>
              </Row>
            </Card>
          )}
        />
      )}
    </View>
  );
}

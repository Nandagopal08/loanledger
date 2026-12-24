import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, Text, Button } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { usePaged, useDebounced, useApi } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, Row, StatusChip, ChoiceChips } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, FREQ_LABEL, LOAN_STATUS_LABEL, fmtDate } from '../utils/format';
import type { Loan, Paged } from '../api/types';
import type { RootStackParamList } from '../navigation/types';

/** Collection desk: search any live loan by borrower, mobile or loan ID and collect. */
export default function CollectionsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'LIVE' | 'OVERDUE'>('LIVE');
  const q = useDebounced(search, 300);
  const today = useApi(() => api.get<{ totals: Record<string, number> }>('/dashboard'), []);
  const list = usePaged<Loan>((page) => api.get<Paged<Loan>>('/loans', { page, limit: 20, status: filter, search: q }), [q, filter]);
  const t = today.data?.totals;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        {t ? (
          <Card style={{ backgroundColor: colors.navy, paddingVertical: spacing.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View>
                <Text style={{ color: '#C7D2FE', fontSize: 12 }}>Collected today</Text>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 20 }}>{inr(t.todayCollection)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: '#C7D2FE', fontSize: 12 }}>Due today (pending)</Text>
                <Text style={{ color: '#FDBA74', fontWeight: '800', fontSize: 20 }}>{inr(t.todayPending)}</Text>
              </View>
            </Row>
          </Card>
        ) : null}
        <Searchbar placeholder="Borrower, mobile or loan ID" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <Row>
          <ChoiceChips value={filter} onChange={setFilter} options={[{ value: 'LIVE', label: 'All active' }, { value: 'OVERDUE', label: 'Overdue only' }]} />
          <View style={{ flex: 1 }} />
          <Button compact icon="history" onPress={() => nav.navigate('Payments')}>History</Button>
        </Row>
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(l) => l._id}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); today.refresh(); }} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={<EmptyState icon="cash-check" title="Nothing to collect" message={search ? 'No active loan matches your search.' : 'No active loans are assigned to you.'} />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: l }) => {
            const b = typeof l.borrower === 'object' ? l.borrower : null;
            return (
              <Card style={{ paddingVertical: spacing.md }} onPress={() => nav.navigate('LoanDetail', { id: l._id })}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }}>{b?.fullName}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{l.loanId} · {FREQ_LABEL[l.frequency]} EMI {inr(l.emiAmount)}</Text>
                    <Text style={{ fontSize: 12, marginTop: 2 }}>O/S {inr(l.outstandingTotal)}{l.overdueAmount ? '' : ` · matures ${fmtDate(l.maturityDate)}`}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 6 }}>
                    {l.overdueAmount ? <StatusChip label={`Overdue ${inr(l.overdueAmount, { decimals: false })}`} tone="danger" /> : <StatusChip status={l.status} label={LOAN_STATUS_LABEL[l.status]} />}
                    <Button mode="contained" compact icon="cash-plus" onPress={() => nav.navigate('CollectPayment', { loanId: l._id })}>Collect</Button>
                  </View>
                </Row>
              </Card>
            );
          }}
        />
      )}
    </View>
  );
}

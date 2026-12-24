import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, FAB, Text } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { usePaged, useDebounced } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Card, EmptyState, ErrorState, ListFooter, Loading, ChoiceChips, Row, StatusChip } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr, FREQ_LABEL, LOAN_STATUS_LABEL, fmtDate, nameOf } from '../utils/format';
import type { Loan, Paged } from '../api/types';
import type { RootStackParamList } from '../navigation/types';

const STATUS = [
  { value: '', label: 'All' },
  { value: 'LIVE', label: 'Active + overdue' },
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'PENDING_APPROVAL', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export default function LoansScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { canCreateLoans, isAdmin } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [freq, setFreq] = useState('');
  const q = useDebounced(search, 350);
  const list = usePaged<Loan>((page) => api.get<Paged<Loan>>('/loans', { page, limit: 20, search: q, status, frequency: freq }), [q, status, freq]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <Searchbar placeholder="Loan ID, borrower name or mobile" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <ChoiceChips value={status} onChange={setStatus} options={STATUS} scroll />
        <ChoiceChips value={freq} onChange={setFreq} options={[{ value: '', label: 'Any frequency' }, ...Object.entries(FREQ_LABEL).map(([value, label]) => ({ value, label }))]} scroll />
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(l) => l._id}
          contentContainerStyle={{ padding: spacing.md, paddingBottom: 96 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={<Text style={{ color: colors.muted, marginBottom: spacing.sm }}>{list.total} loans</Text>}
          ListEmptyComponent={<EmptyState icon="file-document-outline" title="No loans" message="Create a loan from a borrower or the EMI calculator." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: l }) => {
            const b = typeof l.borrower === 'object' ? l.borrower : null;
            const paidPct = l.totalRepayment ? Math.min(100, ((l.totalPaid ?? 0) / l.totalRepayment) * 100) : 0;
            return (
              <Card onPress={() => nav.navigate('LoanDetail', { id: l._id })} style={{ paddingVertical: spacing.md }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }}>{b?.fullName ?? ''}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{l.loanId} · {FREQ_LABEL[l.frequency]} · {inr(l.emiAmount)}{isAdmin && nameOf(l.assignedStaff) ? ` · ${nameOf(l.assignedStaff)}` : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ fontWeight: '800' }}>{inr(l.principal, { decimals: false })}</Text>
                    <StatusChip status={l.status} label={LOAN_STATUS_LABEL[l.status]} />
                  </View>
                </Row>
                {['ACTIVE', 'OVERDUE', 'COMPLETED'].includes(l.status) ? (
                  <View style={{ marginTop: spacing.sm }}>
                    <View style={{ height: 6, backgroundColor: colors.greySoft, borderRadius: 3 }}>
                      <View style={{ width: `${paidPct}%`, height: 6, borderRadius: 3, backgroundColor: l.status === 'OVERDUE' ? colors.danger : colors.success }} />
                    </View>
                    <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>Paid {inr(l.totalPaid, { decimals: false })}</Text>
                      <Text style={{ fontSize: 11, color: l.overdueAmount ? colors.danger : colors.muted }}>{l.overdueAmount ? `Overdue ${inr(l.overdueAmount, { decimals: false })} · ` : ''}O/S {inr(l.outstandingTotal, { decimals: false })}</Text>
                    </Row>
                  </View>
                ) : (
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>Start {fmtDate(l.startDate)}</Text>
                )}
              </Card>
            );
          }}
        />
      )}
      {canCreateLoans ? <FAB icon="plus" label="New loan" style={{ position: 'absolute', right: 16, bottom: 16, backgroundColor: colors.primary }} color="#fff" onPress={() => nav.navigate('LoanForm')} /> : null}
    </View>
  );
}

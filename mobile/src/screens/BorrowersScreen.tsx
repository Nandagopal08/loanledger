import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, FAB, Text, Icon } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { usePaged, useDebounced } from '../hooks/useApi';
import { useAuth } from '../auth/AuthContext';
import { Card, EmptyState, ErrorState, ListFooter, Loading, ChoiceChips, Row, StatusChip } from '../components/ui';
import { StaffPicker } from '../components/StaffPicker';
import { colors, spacing } from '../theme';
import { inr, nameOf } from '../utils/format';
import type { Borrower, Paged } from '../api/types';
import type { RootStackParamList } from '../navigation/types';

export default function BorrowersScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isAdmin } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [overdue, setOverdue] = useState<'all' | 'overdue'>('all');
  const [staffId, setStaffId] = useState('');
  const q = useDebounced(search, 350);
  const list = usePaged<Borrower>(
    (page) => api.get<Paged<Borrower>>('/borrowers', { page, limit: 20, search: q, status, hasOverdue: overdue === 'overdue' ? 'true' : undefined, staffId: staffId || undefined }),
    [q, status, overdue, staffId],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <Searchbar placeholder="Name, mobile, ID or city" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <Row style={{ flexWrap: 'wrap' }}>
          <ChoiceChips value={status} onChange={setStatus} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }, { value: 'ALL', label: 'All' }]} />
          <ChoiceChips value={overdue} onChange={setOverdue} options={[{ value: 'all', label: 'Any' }, { value: 'overdue', label: 'With overdue' }]} />
        </Row>
        {isAdmin ? <StaffPicker label="" value={staffId} onChange={setStaffId} allowAll /> : null}
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(b) => b._id}
          contentContainerStyle={{ padding: spacing.md, paddingBottom: 96 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={<Text style={{ color: colors.muted, marginBottom: spacing.sm }}>{list.total} borrowers</Text>}
          ListEmptyComponent={<EmptyState icon="account-search-outline" title="No borrowers found" message={search ? 'Try a different search.' : 'Add your first borrower.'} />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item }) => (
            <Card onPress={() => nav.navigate('BorrowerDetail', { id: item._id })} style={{ paddingVertical: spacing.md }}>
              <Row>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: colors.primary, fontWeight: '800' }}>{item.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700' }}>{item.fullName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{item.borrowerId} · {item.mobile}{item.city ? ` · ${item.city}` : ''}</Text>
                  {isAdmin && nameOf(item.assignedStaff) ? (
                    <Row style={{ gap: 4 }}><Icon source="account-tie" size={12} color={colors.muted} /><Text style={{ color: colors.muted, fontSize: 12 }}>{nameOf(item.assignedStaff)}</Text></Row>
                  ) : null}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontWeight: '700' }}>{inr(item.outstanding ?? 0, { decimals: false })}</Text>
                  {(item.overdue ?? 0) > 0 ? <StatusChip label={`Overdue ${inr(item.overdue!, { decimals: false })}`} tone="danger" /> : !item.active ? <StatusChip label="Inactive" tone="neutral" /> : <Text style={{ color: colors.muted, fontSize: 11 }}>{item.activeLoans ?? 0} active loans</Text>}
                </View>
              </Row>
            </Card>
          )}
        />
      )}
      <FAB icon="account-plus" label="Add" style={{ position: 'absolute', right: 16, bottom: 16, backgroundColor: colors.primary }} color="#fff" onPress={() => nav.navigate('BorrowerForm')} />
    </View>
  );
}

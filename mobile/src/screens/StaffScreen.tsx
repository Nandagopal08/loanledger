import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, FAB, Text } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged, useDebounced, useApi } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, Row, StatusChip, ChoiceChips } from '../components/ui';
import { colors, spacing } from '../theme';
import { inr } from '../utils/format';
import type { Paged, User } from '../api/types';
import type { ScreenProps } from '../navigation/types';

export default function StaffScreen({ navigation }: ScreenProps<'Staff'>) {
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('true');
  const q = useDebounced(search, 300);
  const list = usePaged<User>((page) => api.get<Paged<User>>('/staff', { page, limit: 30, search: q, active: active || undefined }), [q, active]);
  const perf = useApi(() => api.get<{ items: any[] }>('/staff/performance'), []);
  const byId = new Map((perf.data?.items ?? []).map((p) => [String(p.staffId), p]));
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <Searchbar placeholder="Name, email, code" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <ChoiceChips value={active} onChange={setActive} options={[{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }, { value: '', label: 'All' }]} />
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(u) => u._id}
          contentContainerStyle={{ padding: spacing.md, paddingBottom: 96 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); perf.refresh(); }} />}
          onEndReached={list.loadMore}
          ListEmptyComponent={<EmptyState icon="account-tie-outline" title="No staff" message="Add staff accounts to assign borrowers and collections." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: u }) => {
            const p = byId.get(u._id);
            return (
              <Card onPress={() => navigation.navigate('StaffDetail', { id: u._id })} style={{ paddingVertical: spacing.md }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }}>{u.name}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{u.employeeCode} · {u.email}</Text>
                    {p ? <Text style={{ fontSize: 12, marginTop: 2 }}>This month {inr(p.monthCollection, { decimals: false })} · {p.activeLoans} loans · {p.borrowers} borrowers</Text> : null}
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <StatusChip label={u.role === 'ADMIN' ? 'Admin' : 'Staff'} tone={u.role === 'ADMIN' ? 'info' : 'primary'} />
                    {!u.active ? <StatusChip label="Inactive" tone="neutral" /> : null}
                    {p?.overdueCollections ? <StatusChip label={`Overdue ${inr(p.overdueCollections, { decimals: false })}`} tone="danger" /> : null}
                  </View>
                </Row>
              </Card>
            );
          }}
        />
      )}
      <FAB icon="account-plus" label="Add staff" style={{ position: 'absolute', right: 16, bottom: 16, backgroundColor: colors.primary }} color="#fff" onPress={() => navigation.navigate('StaffForm')} />
    </View>
  );
}

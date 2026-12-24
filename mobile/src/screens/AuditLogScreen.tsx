import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, Text } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged, useDebounced } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, ChoiceChips } from '../components/ui';
import { colors, spacing } from '../theme';
import { fmtDateTime } from '../utils/format';

const TYPES = [
  { value: '', label: 'All' },
  { value: 'Payment', label: 'Payments' },
  { value: 'Loan', label: 'Loans' },
  { value: 'Borrower', label: 'Borrowers' },
  { value: 'User', label: 'Users' },
  { value: 'AppSetting', label: 'Settings' },
  { value: 'Report', label: 'Exports' },
];

export default function AuditLogScreen() {
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const q = useDebounced(search, 350);
  const list = usePaged<any>((page) => api.get<any>('/audit-logs', { page, limit: 30, search: q, entityType }), [q, entityType]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.md, paddingBottom: 0 }}>
        <Searchbar placeholder="Search action, code, person" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', marginBottom: spacing.sm }} />
        <ChoiceChips value={entityType} onChange={setEntityType} options={TYPES} scroll />
      </View>
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(a) => a._id}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          ListEmptyComponent={<EmptyState icon="shield-search" title="No audit entries" />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: a }) => (
            <Card style={{ paddingVertical: spacing.md }}>
              <Text style={{ fontWeight: '700' }}>{a.action.replace(/_/g, ' ')}{a.entityCode ? ` · ${a.entityCode}` : ''}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{fmtDateTime(a.createdAt)} · {a.actorName} ({a.actorRole})</Text>
              {a.summary ? <Text style={{ fontSize: 13, marginTop: 2 }}>{a.summary}</Text> : null}
              {a.after && Object.keys(a.after).length && a.action.endsWith('UPDATED') ? (
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>
                  {Object.keys(a.after).map((k) => `${k}: ${JSON.stringify(a.before?.[k])} → ${JSON.stringify(a.after[k])}`).join('\n')}
                </Text>
              ) : null}
            </Card>
          )}
        />
      )}
    </View>
  );
}

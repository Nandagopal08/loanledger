import React, { useState } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import { Searchbar, Text, IconButton } from 'react-native-paper';
import { api } from '../api/client';
import { usePaged, useDebounced } from '../hooks/useApi';
import { Card, EmptyState, ErrorState, ListFooter, Loading, Row } from '../components/ui';
import { downloadAndShare, downloadAndPrint } from '../components/files';
import { colors, spacing } from '../theme';
import { inr, fmtDateTime } from '../utils/format';
import type { Paged, Receipt } from '../api/types';

export default function ReceiptsScreen() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 350);
  const list = usePaged<Receipt>((page) => api.get<Paged<Receipt>>('/receipts', { page, limit: 25, search: q }), [q]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Searchbar placeholder="Receipt no., borrower or loan" value={search} onChangeText={setSearch} style={{ backgroundColor: '#fff', margin: spacing.md, marginBottom: 0 }} />
      {list.loading ? (
        <Loading />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(r) => r._id}
          contentContainerStyle={{ padding: spacing.md }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          onEndReached={list.loadMore}
          ListEmptyComponent={<EmptyState icon="receipt" title="No receipts" message="Receipts are created automatically for every payment." />}
          ListFooterComponent={<ListFooter loading={list.loadingMore} hasMore={list.hasMore} count={list.items.length} />}
          renderItem={({ item: r }) => (
            <Card style={{ paddingVertical: spacing.sm }}>
              <Row>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700' }}>{r.receiptNumber}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{r.snapshot.borrowerName} · {r.snapshot.loanCode}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{fmtDateTime(r.issuedAt)}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: colors.success }}>{inr(r.snapshot.amountReceived)}</Text>
                <IconButton icon="share-variant" onPress={() => downloadAndShare(`/receipts/${r._id}/pdf`, `${r.receiptNumber}.pdf`)} />
                <IconButton icon="printer" onPress={() => downloadAndPrint(`/receipts/${r._id}/pdf`, `${r.receiptNumber}.pdf`)} />
              </Row>
            </Card>
          )}
        />
      )}
    </View>
  );
}

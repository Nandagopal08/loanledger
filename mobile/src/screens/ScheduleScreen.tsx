import React, { useLayoutEffect } from 'react';
import { View, FlatList } from 'react-native';
import { Text } from 'react-native-paper';
import { colors, spacing } from '../theme';
import { inr, fmtDate } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

export function ScheduleHeader() {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.navy, paddingVertical: 8, paddingHorizontal: spacing.md }}>
      {['#', 'Due date', 'Principal', 'Interest', 'EMI', 'Balance'].map((h, i) => (
        <Text key={h} style={{ color: '#fff', fontWeight: '700', fontSize: 11, flex: i === 0 ? 0.4 : i === 1 ? 1.2 : 1, textAlign: i > 1 ? 'right' : 'left' }}>{h}</Text>
      ))}
    </View>
  );
}

export default function ScheduleScreen({ route, navigation }: ScreenProps<'Schedule'>) {
  const { result, title } = route.params;
  useLayoutEffect(() => navigation.setOptions({ title: title ?? 'Schedule' }), [navigation, title]);
  return (
    <View style={{ flex: 1, backgroundColor: '#fff' }}>
      <View style={{ padding: spacing.md, backgroundColor: colors.primarySoft }}>
        <Text style={{ fontWeight: '700', color: colors.navy }}>{result.numberOfInstalments} instalments · EMI {inr(result.emi)} · Total {inr(result.totalRepayment)}</Text>
      </View>
      <ScheduleHeader />
      <FlatList
        data={result.schedule}
        keyExtractor={(r) => String(r.number)}
        initialNumToRender={40}
        renderItem={({ item, index }) => (
          <View style={{ flexDirection: 'row', paddingVertical: 8, paddingHorizontal: spacing.md, backgroundColor: index % 2 ? colors.greySoft : '#fff' }}>
            <Text style={{ flex: 0.4, fontSize: 11 }}>{item.number}</Text>
            <Text style={{ flex: 1.2, fontSize: 11 }}>{fmtDate(item.dueDate)}</Text>
            <Text style={{ flex: 1, fontSize: 11, textAlign: 'right' }}>{inr(item.principal, { decimals: false })}</Text>
            <Text style={{ flex: 1, fontSize: 11, textAlign: 'right' }}>{inr(item.interest, { decimals: false })}</Text>
            <Text style={{ flex: 1, fontSize: 11, textAlign: 'right', fontWeight: '700' }}>{inr(item.emi)}</Text>
            <Text style={{ flex: 1, fontSize: 11, textAlign: 'right', color: colors.muted }}>{inr(item.closingBalance, { decimals: false })}</Text>
          </View>
        )}
      />
    </View>
  );
}

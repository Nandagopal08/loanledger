import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable, Platform, StyleProp, ViewStyle } from 'react-native';
import { Alert } from '../utils/alert';
import { Text, ActivityIndicator, Button, TextInput, HelperText, Chip, Icon } from 'react-native-paper';
import DatePickerDialog from './DatePickerDialog';
import { colors, radius, spacing, toneColors, Tone, statusTone } from '../theme';
import { fmtDate, isoToDate, todayISO } from '../utils/format';
import type { ApiError } from '../api/client';

export function Screen({ children, refreshing, onRefresh, padded = true, contentStyle }: { children: React.ReactNode; refreshing?: boolean; onRefresh?: () => void; padded?: boolean; contentStyle?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={[padded && { padding: spacing.lg, paddingBottom: 40 }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.primary]} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const body = <View style={[s.card, style]}>{children}</View>;
  return onPress ? (
    <Pressable onPress={onPress} android_ripple={{ color: colors.primarySoft }} style={({ pressed }) => [{ opacity: pressed && Platform.OS !== 'android' ? 0.8 : 1 }]}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <View style={s.sectionRow}>
      <Text variant="titleMedium" style={s.section}>
        {children}
      </Text>
      {action}
    </View>
  );
}

export function StatCard({ label, value, icon, tone = 'primary', hint, onPress }: { label: string; value: string; icon: string; tone?: Tone; hint?: string; onPress?: () => void }) {
  const t = toneColors(tone);
  return (
    <Card style={s.stat} onPress={onPress}>
      <View style={[s.statIcon, { backgroundColor: t.bg }]}>
        <Icon source={icon} size={18} color={t.fg} />
      </View>
      <Text variant="labelMedium" style={{ color: colors.muted, marginTop: spacing.sm }} numberOfLines={1}>
        {label}
      </Text>
      <Text variant="titleLarge" style={{ fontWeight: '700', color: colors.text }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {hint ? (
        <Text variant="labelSmall" style={{ color: colors.muted }} numberOfLines={1}>
          {hint}
        </Text>
      ) : null}
    </Card>
  );
}

export function StatusChip({ status, label, tone }: { status?: string; label: string; tone?: Tone }) {
  const t = toneColors(tone ?? statusTone(status ?? ''));
  return (
    <View style={[s.chip, { backgroundColor: t.bg }]}>
      <Text style={{ color: t.fg, fontSize: 11, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

export function KV({ label, value, valueColor, bold }: { label: string; value: React.ReactNode; valueColor?: string; bold?: boolean }) {
  return (
    <View style={s.kv}>
      <Text style={{ color: colors.muted, flex: 1 }}>{label}</Text>
      {typeof value === 'string' || typeof value === 'number' ? (
        <Text style={{ color: valueColor ?? colors.text, fontWeight: bold ? '700' : '600', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
      ) : (
        value
      )}
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  return (
    <View style={s.center}>
      <ActivityIndicator size="large" />
      {label ? <Text style={{ marginTop: spacing.md, color: colors.muted }}>{label}</Text> : null}
    </View>
  );
}

export function EmptyState({ icon = 'inbox-outline', title, message, action }: { icon?: string; title: string; message?: string; action?: React.ReactNode }) {
  return (
    <View style={[s.center, { paddingVertical: 48 }]}>
      <View style={[s.emptyIcon]}>
        <Icon source={icon} size={34} color={colors.primary} />
      </View>
      <Text variant="titleMedium" style={{ marginTop: spacing.md, fontWeight: '700' }}>
        {title}
      </Text>
      {message ? <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 4, paddingHorizontal: 24 }}>{message}</Text> : null}
      {action ? <View style={{ marginTop: spacing.lg }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError | Error | null; onRetry?: () => void }) {
  return (
    <EmptyState
      icon="alert-circle-outline"
      title="Something went wrong"
      message={error?.message ?? 'Please try again'}
      action={onRetry ? <Button mode="contained" onPress={onRetry}>Try again</Button> : undefined}
    />
  );
}

export function ErrorBanner({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <View style={s.errorBanner}>
      <Icon source="alert-circle" size={18} color={colors.danger} />
      <Text style={{ color: colors.danger, marginLeft: 8, flex: 1 }}>{message}</Text>
    </View>
  );
}

export function Field({ label, value, onChangeText, error, ...rest }: Omit<React.ComponentProps<typeof TextInput>, 'error'> & { label: string; error?: string }) {
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <TextInput mode="outlined" label={label} value={value} onChangeText={onChangeText} error={!!error} dense outlineStyle={{ borderRadius: radius.md }} {...rest} />
      {error ? (
        <HelperText type="error" visible style={{ paddingHorizontal: 4 }}>
          {error}
        </HelperText>
      ) : null}
    </View>
  );
}

export function DateField({ label, value, onChange, error, minimumDate, optional }: { label: string; value: string | null; onChange: (v: string | null) => void; error?: string; minimumDate?: Date; optional?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <Pressable onPress={() => setOpen(true)}>
        <View pointerEvents="none">
          <TextInput
            mode="outlined"
            label={label}
            value={value ? fmtDate(value) : ''}
            placeholder={optional ? 'Default' : undefined}
            dense
            outlineStyle={{ borderRadius: radius.md }}
            error={!!error}
            right={<TextInput.Icon icon="calendar" />}
            editable={false}
          />
        </View>
      </Pressable>
      {optional && value ? (
        <Button compact mode="text" onPress={() => onChange(null)} style={{ alignSelf: 'flex-start' }}>
          Use default
        </Button>
      ) : null}
      {error ? <HelperText type="error">{error}</HelperText> : null}
      {open ? (
        <DatePickerDialog
          value={value ? isoToDate(value) : new Date()}
          minimumDate={minimumDate}
          onDone={(iso) => {
            setOpen(false);
            if (iso) onChange(iso);
          }}
        />
      ) : null}
    </View>
  );
}

export function ChoiceChips<T extends string>({ label, options, value, onChange, scroll }: { label?: string; options: Array<{ value: T; label: string }>; value: T | null | undefined; onChange: (v: T) => void; scroll?: boolean }) {
  const chips = options.map((o) => (
    <Chip
      key={o.value}
      selected={value === o.value}
      showSelectedCheck={false}
      onPress={() => onChange(o.value)}
      style={[s.choice, value === o.value && { backgroundColor: colors.primary }]}
      textStyle={{ color: value === o.value ? '#fff' : colors.text, fontSize: 13 }}
      compact
    >
      {o.label}
    </Chip>
  ));
  return (
    <View style={{ marginBottom: spacing.sm }}>
      {label ? (
        <Text variant="labelMedium" style={{ color: colors.muted, marginBottom: 6 }}>
          {label}
        </Text>
      ) : null}
      {scroll ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {chips}
        </ScrollView>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{chips}</View>
      )}
    </View>
  );
}

export function ListFooter({ loading, hasMore, count }: { loading: boolean; hasMore: boolean; count: number }) {
  if (loading) return <ActivityIndicator style={{ margin: 16 }} />;
  if (!hasMore && count > 0)
    return <Text style={{ textAlign: 'center', color: colors.muted, margin: 16, fontSize: 12 }}>{count} shown · end of list</Text>;
  return null;
}

export function confirm(title: string, message: string, confirmText = 'Confirm', destructive = false): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmText, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export function Row({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, style]}>{children}</View>;
}

export const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, marginBottom: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, elevation: 1, shadowColor: '#0B1F4B', shadowOpacity: 0.05, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  section: { fontWeight: '700', color: colors.navy },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.md, marginBottom: spacing.sm },
  stat: { flex: 1, minWidth: '46%', padding: spacing.md, marginBottom: 0 },
  statIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  emptyIcon: { width: 68, height: 68, borderRadius: 34, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  errorBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.md },
  choice: { backgroundColor: colors.greySoft, borderRadius: 999 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});

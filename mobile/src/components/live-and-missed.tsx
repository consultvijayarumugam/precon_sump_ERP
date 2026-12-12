import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { liveSummary, type NativeLiveStatus } from '../lib/live-status';
import { formatDateTime } from '../lib/workflow';
import { liveStatusAvailable, nativeStatus } from '../live-status-native';
import { colors } from '../theme';
import { useResource } from '../use-resource';

interface MissedCalls {
  count: number;
  items: { followUpId: string; lead: { id: string; name: string | null; phone: string }; missedAt: string; rejected: boolean }[];
}

/** "Live status is on" (or what's wrong), on Home. Tapping opens the Live status screen. */
export function LiveStatusPill() {
  const router = useRouter();
  const [status, setStatus] = useState<NativeLiveStatus | null>(null);
  const [now, setNow] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const load = () =>
        void nativeStatus().then((s) => {
          if (!alive) return;
          setStatus(s);
          setNow(Date.now());
        });
      load();
      const timer = setInterval(load, 15_000);
      return () => {
        alive = false;
        clearInterval(timer);
      };
    }, []),
  );
  if (!liveStatusAvailable || !status) return null;
  const s = liveSummary(status, now);
  const tone = s.tone === 'on' ? styles.on : s.tone === 'warn' ? styles.warn : styles.off;
  const color = s.tone === 'on' ? colors.green : s.tone === 'warn' ? colors.amber : colors.red;
  return (
    <Pressable testID="live-pill" onPress={() => router.push('/live-status')} style={({ pressed }) => [styles.pill, tone, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${s.title}. ${s.detail}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={styles.flex}>
        <Text style={[styles.pillTitle, { color }]}>{s.title}</Text>
        {s.tone !== 'on' && (
          <Text style={styles.pillDetail} numberOfLines={2}>
            {s.detail}
          </Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
    </Pressable>
  );
}

/** Leads who called and weren't answered, waiting for a call back. Hidden when there are none. */
export function MissedCallsCard() {
  const router = useRouter();
  const { data } = useResource<MissedCalls>('/calls/missed');
  if (!data || data.count === 0) return null;
  return (
    <View testID="missed-calls" style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="call-outline" size={20} color={colors.red} />
        <Text style={styles.title}>Missed calls</Text>
        <View style={styles.count}>
          <Text style={styles.countText}>{data.count}</Text>
        </View>
      </View>
      <Text style={styles.hint}>Leads who called you and weren’t answered. Call them back.</Text>
      {data.items.slice(0, 4).map((m) => (
        <Pressable key={m.followUpId} onPress={() => router.push(`/lead/${m.lead.id}`)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
          <Text style={styles.name} numberOfLines={1}>
            {m.lead.name ?? m.lead.phone}
          </Text>
          <Text style={styles.when}>
            {m.rejected ? 'Rejected' : 'Missed'} {formatDateTime(new Date(m.missedAt))}
          </Text>
        </Pressable>
      ))}
      {data.count > 4 && (
        <Pressable onPress={() => router.push('/follow-ups')} accessibilityRole="button">
          <Text style={styles.more}>All {data.count} in follow-ups</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginTop: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  on: { backgroundColor: colors.greenLight, borderColor: colors.greenLine },
  warn: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  off: { backgroundColor: colors.redLight, borderColor: colors.redLine },
  dot: { width: 10, height: 10, borderRadius: 5 },
  pillTitle: { fontSize: 14, fontWeight: '700' },
  pillDetail: { fontSize: 13, color: colors.ink2, marginTop: 1 },
  card: { marginHorizontal: 12, marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.redLine, backgroundColor: colors.redLight },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 17, fontWeight: '700', color: colors.red, flex: 1 },
  count: { minWidth: 26, height: 26, borderRadius: 13, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  countText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  hint: { fontSize: 13, color: colors.ink2, marginTop: 4, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.redLine },
  name: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.ink },
  when: { fontSize: 13, color: colors.ink3 },
  more: { fontSize: 14, fontWeight: '600', color: colors.red, marginTop: 8 },
});

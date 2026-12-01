import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ConstructionBadge } from '../components/construction';
import { DateRangeBar } from '../components/date-range-bar';
import { Chip, ErrorBanner, inputStyle, StageBadge } from '../components/ui';
import type { ConstructionList } from '../lib/construction';
import { ALL_TIME, rangeLabel, type DateRange } from '../lib/date-range';
import { handoverQuery, isLate, salespersonChip, sinceLabel, stageLine, summaryLine, type HandoverItem, type HandoverView, type SalespersonSummary } from '../lib/handovers';
import { isUnnamed, leadLabel } from '../lib/phone';
import type { PipelineStage } from '../lib/sales';
import { formatDateTime } from '../lib/workflow';
import { useSession, useUser } from '../session';
import { colors } from '../theme';
import { useBottomPad } from '../use-bottom-pad';
import { useResource } from '../use-resource';

const PAGE_SIZE = 30;

const Row = memo(function Row({ item }: { item: HandoverItem }) {
  const router = useRouter();
  const late = isLate(item.nextFollowUpAt);
  return (
    <Pressable
      testID={`handed-${leadLabel(item)}`}
      onPress={() => router.push(`/lead/${item.id}`)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityHint="Opens the lead with its notes, voice notes, calls and follow-ups"
    >
      <View style={styles.nameRow}>
        <Text style={styles.name} numberOfLines={1}>
          {leadLabel(item)}
        </Text>
        <StageBadge status={item.status} stage={item.stage} />
      </View>
      <View style={styles.badgeRow}>
        <ConstructionBadge stage={item.constructionStage} />
        {!item.touched && (
          <View style={styles.untouched}>
            <Text style={styles.untouchedText}>Not touched yet</Text>
          </View>
        )}
      </View>
      <Text style={styles.details}>
        {[isUnnamed(item) ? null : item.phone, item.assignedTo ? `With ${item.assignedTo.fullName}` : 'Not assigned'].filter(Boolean).join(' · ')}
      </Text>
      {item.latestRemark ? (
        <Text style={styles.remark} numberOfLines={2}>
          {item.latestRemark.text}
          <Text style={styles.remarkWhen}>
            {'  '}
            {formatDateTime(item.latestRemark.at)}
            {item.latestRemark.author ? ` · ${item.latestRemark.author}` : ''}
          </Text>
        </Text>
      ) : (
        <Text style={styles.muted}>No remarks yet</Text>
      )}
      <Text style={[styles.when, late && styles.late]}>
        {item.nextFollowUpAt ? `Next follow-up ${formatDateTime(item.nextFollowUpAt)}${late ? ' (overdue)' : ''}` : 'No follow-up planned'}
      </Text>
      <Text style={styles.since}>{sinceLabel(item.daysSinceHandover)}</Text>
    </Pressable>
  );
});

function SummaryCard({ s, stages, active, onPress }: { s: SalespersonSummary; stages: { id: string; name: string }[]; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.summary, active && styles.summaryOn]} accessibilityRole="button" accessibilityState={{ selected: active }} testID={`summary-${s.fullName}`}>
      <Text style={styles.summaryName}>{s.fullName}</Text>
      <Text style={styles.summaryLine}>{summaryLine(s)}</Text>
      <Text style={styles.summaryStages}>{stageLine(s, stages)}</Text>
    </Pressable>
  );
}

/**
 * Handed over: every lead this telecaller qualified and handed to sales, even now the
 * salesperson owns it. Filter by salesperson (with counts), lead status, construction
 * stage, handover dates and search; a summary per salesperson on top. Admins pick a
 * telecaller (or all). Tapping a lead opens the normal lead screen and its rules.
 */
export function HandedOverScreen() {
  const { api } = useSession();
  const { can } = useUser();
  const pad = useBottomPad();
  const isAdmin = can('leads.read_all');
  const stages = useResource<PipelineStage[]>('/pipeline-stages');
  const construction = useResource<ConstructionList>('/construction-stages');
  const telecallers = useResource<{ id: string; fullName: string; isActive: boolean; handedOver: number }[]>(isAdmin ? '/handovers/telecallers' : null);
  const [telecallerId, setTelecallerId] = useState<string | null>(null);
  const [salespersonId, setSalespersonId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [constructionStageId, setConstructionStageId] = useState<string | null>(null);
  const [range, setRange] = useState<DateRange>(ALL_TIME);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [view, setView] = useState<HandoverView | null>(null);
  const [items, setItems] = useState<HandoverItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(true);
  const latest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (nextPage: number, pulled = false) => {
      const run = ++latest.current;
      setLoading(true);
      if (pulled) setRefreshing(true);
      try {
        const result = await api<HandoverView>(
          handoverQuery({ telecallerId, salespersonId, stageId, constructionStageId, search: term, from: range.from, to: range.to, page: nextPage, pageSize: PAGE_SIZE }),
        );
        if (run !== latest.current) return;
        setView(result);
        setItems((prev) => (nextPage === 1 ? result.items : [...prev, ...result.items]));
        setPage(nextPage);
        setError(null);
      } catch (err) {
        if (run === latest.current) setError(err instanceof Error ? err.message : 'Could not load your handed-over leads.');
      } finally {
        if (run === latest.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [api, telecallerId, salespersonId, stageId, constructionStageId, term, range],
  );

  useFocusEffect(
    useCallback(() => {
      void load(1);
    }, [load]),
  );

  const stageList = (stages.data ?? []).map((s) => ({ id: s.id, name: s.name }));
  const stageCount = (id: string) => view?.stages.find((c) => c.stageId === id)?.count ?? 0;
  const constructionCount = (id: string | null) => view?.construction.find((c) => c.constructionStageId === id)?.count ?? 0;
  const allTotal = view?.salespeople.reduce((n, s) => n + s.total, 0);
  const more = view !== null && items.length < view.total;
  const pickSalesperson = (id: string | null) => setSalespersonId((cur) => (cur === id ? null : id));

  return (
    <View style={styles.page}>
      <Stack.Screen options={{ title: 'Handed over' }} />
      <FlatList
        testID="handed-over"
        data={items}
        keyExtractor={(l) => l.id}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              stages.reload();
              void load(1, true);
            }}
            colors={[colors.blue]}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => more && !loading && void load(page + 1)}
        ListHeaderComponent={
          <View>
            {isAdmin && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled" testID="telecaller-chips">
                <Chip testID="telecaller-all" label="All telecallers" active={telecallerId === null} onPress={() => setTelecallerId(null)} />
                {(telecallers.data ?? []).map((t) => (
                  <Chip key={t.id} testID={`telecaller-${t.fullName}`} label={`${t.fullName} ${t.handedOver}`} active={telecallerId === t.id} onPress={() => setTelecallerId(t.id)} />
                ))}
              </ScrollView>
            )}
            <View style={styles.searchRow}>
              <Ionicons name="search" size={20} color={colors.ink3} style={styles.searchIcon} />
              <TextInput
                testID="handed-search"
                style={[inputStyle, styles.search]}
                value={search}
                onChangeText={setSearch}
                placeholder="Search name, phone or city"
                placeholderTextColor={colors.ink3}
                returnKeyType="search"
                autoCorrect={false}
              />
            </View>
            <Text style={styles.filterLabel}>Salesperson</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled" testID="salesperson-chips">
              <Chip testID="salesperson-all" label={`All${allTotal !== undefined ? ` ${allTotal}` : ''}`} active={salespersonId === null} onPress={() => setSalespersonId(null)} />
              {(view?.salespeople ?? []).map((s) => (
                <Chip key={s.id ?? 'none'} testID={`salesperson-${s.fullName}`} label={salespersonChip(s)} active={salespersonId === (s.id ?? 'none')} onPress={() => setSalespersonId(s.id ?? 'none')} />
              ))}
            </ScrollView>
            <Text style={styles.filterLabel}>Lead status</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled" testID="handed-stage-chips">
              <Chip testID="handed-stage-all" label="All statuses" active={stageId === null} onPress={() => setStageId(null)} />
              {(stages.data ?? [])
                .filter((s) => s.isActive || stageCount(s.id) > 0 || s.id === stageId)
                .map((s) => (
                  <Chip
                    key={s.id}
                    testID={`handed-stage-${s.name}`}
                    label={view ? `${s.name} ${stageCount(s.id)}` : s.name}
                    active={stageId === s.id}
                    onPress={() => setStageId(s.id)}
                    tone={s.kind === 'WON' ? 'good' : s.kind === 'LOST' ? 'danger' : undefined}
                  />
                ))}
            </ScrollView>
            <Text style={styles.filterLabel}>Construction stage</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled" testID="handed-construction-chips">
              <Chip testID="handed-construction-all" label="All" active={constructionStageId === null} onPress={() => setConstructionStageId(null)} />
              <Chip
                testID="handed-construction-none"
                label={`${construction.data?.notKnown.name ?? 'Not known'}${view ? ` ${constructionCount(null)}` : ''}`}
                active={constructionStageId === 'none'}
                onPress={() => setConstructionStageId('none')}
              />
              {(construction.data?.stages ?? [])
                .filter((c) => c.isActive || constructionCount(c.id) > 0 || c.id === constructionStageId)
                .map((c) => (
                  <Chip key={c.id} testID={`handed-construction-${c.name}`} label={view ? `${c.name} ${constructionCount(c.id)}` : c.name} active={constructionStageId === c.id} onPress={() => setConstructionStageId(c.id)} />
                ))}
            </ScrollView>
            <DateRangeBar value={range} onChange={setRange} caption={`Handed over: ${rangeLabel(range)}`} testID="handed-dates" />
            <ErrorBanner message={error ?? stages.error} />

            {view && view.salespeople.length > 0 && (
              <View style={styles.summaryBlock}>
                <Pressable onPress={() => setShowSummary((v) => !v)} style={styles.summaryHead} accessibilityRole="button" testID="toggle-summary">
                  <Text style={styles.summaryTitle}>By salesperson</Text>
                  <Ionicons name={showSummary ? 'chevron-up' : 'chevron-down'} size={20} color={colors.ink3} />
                </Pressable>
                {showSummary &&
                  view.salespeople.map((s) => (
                    <SummaryCard key={s.id ?? 'none'} s={s} stages={stageList} active={salespersonId === (s.id ?? 'none')} onPress={() => pickSalesperson(s.id ?? 'none')} />
                  ))}
              </View>
            )}
            {view && (
              <Text style={styles.count} testID="handed-count">
                {view.total} lead{view.total === 1 ? '' : 's'} handed over
                {view.telecaller && isAdmin ? ` by ${view.telecaller.fullName}` : ''}
              </Text>
            )}
          </View>
        }
        renderItem={({ item }) => <Row item={item} />}
        ListEmptyComponent={!loading && view?.total === 0 ? <Text style={styles.empty}>No handed-over leads match. Try All or All time.</Text> : undefined}
        ListFooterComponent={loading && !refreshing ? <ActivityIndicator style={styles.spinner} color={colors.blue} /> : undefined}
        contentContainerStyle={{ paddingBottom: pad }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  pressed: { opacity: 0.85 },
  searchRow: { marginHorizontal: 12, marginTop: 12, justifyContent: 'center' },
  searchIcon: { position: 'absolute', left: 14, zIndex: 1 },
  search: { paddingLeft: 44 },
  filterLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, color: colors.ink3, marginHorizontal: 16, marginTop: 12 },
  filters: { gap: 8, paddingHorizontal: 12, paddingTop: 6 },
  summaryBlock: { marginHorizontal: 12, marginTop: 12, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  summaryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, minHeight: 48 },
  summaryTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },
  summary: { paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  summaryOn: { backgroundColor: colors.tint },
  summaryName: { fontSize: 15, fontWeight: '700', color: colors.ink },
  summaryLine: { fontSize: 13, fontWeight: '600', color: colors.ink2, marginTop: 2 },
  summaryStages: { fontSize: 13, color: colors.ink3, marginTop: 2 },
  count: { fontSize: 13, color: colors.ink3, marginHorizontal: 16, marginTop: 12, marginBottom: 6 },
  row: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 12, marginHorizontal: 12, marginBottom: 8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  untouched: { backgroundColor: '#FEF3C7', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  untouchedText: { fontSize: 12, fontWeight: '700', color: '#B45309' },
  details: { fontSize: 13, color: colors.ink2, marginTop: 4 },
  remark: { fontSize: 14, color: colors.ink, marginTop: 4 },
  remarkWhen: { fontSize: 12, color: colors.ink3 },
  muted: { fontSize: 13, color: colors.ink3, marginTop: 4 },
  when: { fontSize: 13, fontWeight: '600', color: colors.ink2, marginTop: 4 },
  late: { color: colors.red },
  since: { fontSize: 12, color: colors.ink3, marginTop: 3 },
  empty: { fontSize: 15, color: colors.ink2, textAlign: 'center', marginTop: 40, marginHorizontal: 24 },
  spinner: { marginVertical: 16 },
});

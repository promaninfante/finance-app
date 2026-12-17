import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, Share, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  Categorizer,
  findDuplicates,
  parseEvent,
  BUILTIN_TEMPLATES,
  type CaptureEvent,
  type ParseResult,
  type Suggestion,
} from '@finance/core';
import { addDecision, addEvents, clearInbox, loadDecisions, loadEvents, localIso, type Decision } from './src/inbox';
import { sampleEvents } from './src/samples';
import { useCapture } from './src/useCapture';

/** The 13 system categories from supabase/migrations/004_seed.sql. */
const CATEGORIES = [
  'Groceries', 'Food & Dining', 'Transport', 'Shopping', 'Health', 'Entertainment', 'Utilities',
  'Rent & Housing', 'Subscriptions', 'Travel', 'Income', 'Transfers', 'Other',
];

interface Row {
  event: CaptureEvent;
  result: ParseResult;
  suggestion?: Suggestion;
  decision?: Decision;
  duplicateOf?: string;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const c = usePalette();
  const [tab, setTab] = useState<'log' | 'setup'>('log');
  const [events, setEvents] = useState<CaptureEvent[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);

  const reload = useCallback(async () => {
    setEvents(await loadEvents());
    setDecisions(await loadDecisions());
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  useCapture(() => void reload());

  const rows = useMemo(() => buildRows(events, decisions), [events, decisions]);
  const counts = useMemo(() => {
    const k = { parsed: 0, ignored: 0, failed: 0 };
    for (const r of rows) k[r.result.status]++;
    return k;
  }, [rows]);

  const decide = async (row: Row, category: string) => {
    const tx = row.result.tx;
    if (!tx) return;
    await addDecision({ eventId: row.event.id, category, merchant: tx.merchantRaw ?? tx.merchant ?? '', amount: tx.amount, at: localIso() });
    setDecisions(await loadDecisions());
  };

  const exportCorpus = async () => {
    const payload = { exportedAt: localIso(), note: 'Real bank notifications. Keep in corpus/ (gitignored); never commit.', events, decisions };
    await Share.share({ message: JSON.stringify(payload, null, 2) });
  };

  const clear = () =>
    Alert.alert('Clear the capture log?', 'Deletes every captured event and category choice on this phone. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => void clearInbox().then(reload) },
    ]);

  return (
    <SafeAreaView style={[s.fill, { backgroundColor: c.bg }]} edges={['top', 'left', 'right']}>
      <StatusBar style="auto" />
      <View style={s.head}>
        <Text style={[s.title, { color: c.ink }]}>Muntje capture</Text>
        <View style={[s.seg, { backgroundColor: c.track }]}>
          {(['log', 'setup'] as const).map((t) => (
            <Pressable key={t} onPress={() => setTab(t)} style={[s.segItem, tab === t && { backgroundColor: c.card }]} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
              <Text style={[s.segText, { color: c.ink }, tab === t && s.bold]}>{t === 'log' ? 'Capture log' : 'Setup'}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {tab === 'setup' ? (
        <SetupGuide />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.event.id}
          contentContainerStyle={s.list}
          ListHeaderComponent={
            <View>
              <View style={[s.card, { backgroundColor: c.mint }]}>
                <Text style={[s.big, { color: c.mintInk }]}>{events.length} captured</Text>
                <Text style={{ color: c.mintInk }}>
                  {counts.parsed} parsed · {counts.ignored} ignored · {counts.failed} need a look
                </Text>
              </View>
              <View style={s.actions}>
                <Btn label="Add samples" onPress={() => void addEvents(sampleEvents()).then(reload)} />
                <Btn label="Export" onPress={() => void exportCorpus()} disabled={!events.length} />
                <Btn label="Clear" onPress={clear} disabled={!events.length} />
              </View>
            </View>
          }
          ListEmptyComponent={
            <Text style={[s.empty, { color: c.mute }]}>
              Nothing captured yet. Set up the Shortcuts automations (Setup tab), or tap Add samples to try it.
            </Text>
          }
          renderItem={({ item }) => <EventCard row={item} onDecide={(cat) => void decide(item, cat)} />}
        />
      )}
    </SafeAreaView>
  );
}

function buildRows(events: CaptureEvent[], decisions: Decision[]): Row[] {
  const byEvent = new Map(decisions.map((d) => [d.eventId, d]));
  const categorizer = new Categorizer({
    observations: decisions.filter((d) => d.merchant).map((d) => ({ merchant: d.merchant, category: d.category, amount: d.amount, at: d.at })),
  });
  const parsed = events.map((event) => ({ event, result: parseEvent(event, { templates: BUILTIN_TEMPLATES }) }));
  const dupes = findDuplicates(
    parsed
      .filter((p) => p.result.tx)
      .map((p) => ({ id: p.event.id, amount: p.result.tx!.amount, currency: p.result.tx!.currency, occurredAt: p.event.receivedAt, card: p.result.tx!.card, source: p.event.source })),
  );
  const dupOf = new Map(dupes.flatMap((g) => g.drop.map((d) => [d, g.keep] as const)));

  return parsed
    .map(({ event, result }) => {
      const tx = result.tx;
      const suggestion = tx && tx.kind !== 'declined' ? categorizer.suggest({ merchant: tx.merchant ?? tx.merchantRaw, amount: tx.amount }) : undefined;
      return { event, result, suggestion, decision: byEvent.get(event.id), duplicateOf: dupOf.get(event.id) };
    })
    .sort((a, b) => Date.parse(b.event.receivedAt) - Date.parse(a.event.receivedAt));
}

function EventCard({ row, onDecide }: { row: Row; onDecide: (category: string) => void }) {
  const c = usePalette();
  const [more, setMore] = useState(false);
  const { event, result, suggestion, decision, duplicateOf } = row;
  const tx = result.tx;
  const raw = event.source === 'notification' ? [event.title, event.subtitle, event.body].filter(Boolean).join(' · ') : `${event.merchant ?? '?'} · ${event.amount ?? '?'} · ${event.card ?? ''}`;
  const time = event.receivedAt.slice(11, 16);
  const label = event.source === 'applepay' ? 'Apple Pay' : (event.app ?? 'Notification');

  // Always offer three buttons: the suggestions first, then common fallbacks for the direction of the money.
  const fallback = tx && tx.amount > 0 ? ['Income', 'Transfers', 'Other'] : ['Groceries', 'Food & Dining', 'Shopping', 'Transport'];
  const suggested = suggestion?.candidates.map((x) => x.category) ?? [];
  const choices = [...suggested, ...fallback.filter((f) => !suggested.includes(f))].slice(0, 3);
  const shown = more ? CATEGORIES : choices;

  return (
    <View style={[s.card, { backgroundColor: c.card }, duplicateOf && s.dim]}>
      <Text style={{ color: c.mute }}>
        {time} · {label} · via {result.via ?? '—'} · {Math.round(result.confidence * 100)}%
      </Text>
      {tx ? (
        <View style={s.row}>
          <Text style={[s.merchant, { color: c.ink }]} numberOfLines={1}>
            {tx.merchant ?? kindLabel(tx.kind)}
          </Text>
          <Text style={[s.amount, { color: tx.amount > 0 ? c.good : c.ink }]}>
            {tx.amount > 0 ? '+' : '−'}
            {Math.abs(tx.amount).toFixed(2)} {tx.currency}
          </Text>
        </View>
      ) : (
        <Text style={[s.merchant, { color: c.mute }]}>
          {result.status === 'ignored' ? 'Ignored' : 'Not understood'}: {result.reason}
        </Text>
      )}
      <Text style={{ color: c.mute }} numberOfLines={3}>
        {raw}
      </Text>
      {tx && (
        <Text style={{ color: c.mute }}>
          {kindLabel(tx.kind)}
          {tx.card ? ` · card ••${tx.card}` : ''}
          {tx.balance !== undefined ? ` · balance ${tx.balance.toFixed(2)}` : ''}
        </Text>
      )}
      {duplicateOf ? (
        <Text style={{ color: c.mute }}>Same purchase as the bank notification: merged.</Text>
      ) : decision ? (
        <Text style={[s.bold, { color: c.ink, marginTop: 6 }]}>✓ {decision.category}</Text>
      ) : tx && tx.kind !== 'declined' ? (
        <View style={{ marginTop: 6 }}>
          {suggestion && suggestion.source !== 'none' && <Text style={{ color: c.mute }}>{suggestion.reason}</Text>}
          <View style={s.chips}>
            {shown.map((cat, i) => (
              <Pressable key={cat} onPress={() => onDecide(cat)} style={[s.chip, { borderColor: c.line }, i === 0 && !more && { backgroundColor: c.ink, borderColor: c.ink }]} accessibilityRole="button">
                <Text style={[s.bold, { color: i === 0 && !more ? c.bg : c.ink }]}>{cat}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => setMore(!more)} style={[s.chip, { borderColor: c.line }]} accessibilityRole="button">
              <Text style={{ color: c.ink }}>{more ? 'Less' : 'More…'}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function SetupGuide() {
  const c = usePalette();
  const steps: Array<[string, string]> = [
    ['Turn on bank pushes', 'In each bank app, switch on a notification for every card payment (not only large ones), plus incoming money if offered.'],
    ['Bank notification automation (iOS 27+)', 'Shortcuts → Automation → + → Notification → choose your bank app → Run Immediately. Add the action "Log bank notification" (Muntje) and map App, Title, Subtitle and Body from the Shortcut Input. Repeat for each bank app.'],
    ['Apple Pay automation', 'Shortcuts → Automation → + → Wallet (Transaction) → choose your cards → Run Immediately. Add "Log Apple Pay payment" and map Merchant, Amount and Card.'],
    ['Open Muntje now and then', 'Captures wait in a queue of up to 100 until the app opens. Pay with card and phone for two weeks, then tap Export and save the file to corpus/ on your Mac.'],
    ['What we measure', 'Share of payments that produced a capture, delay, and how each bank words its messages. That becomes the real bank templates.'],
  ];
  return (
    <ScrollView contentContainerStyle={s.list}>
      {steps.map(([h, b], i) => (
        <View key={h} style={[s.card, { backgroundColor: c.card }]}>
          <Text style={[s.bold, { color: c.ink, fontSize: 16 }]}>
            {i + 1}. {h}
          </Text>
          <Text style={{ color: c.ink, marginTop: 4, lineHeight: 20 }}>{b}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

function Btn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const c = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.btn, { backgroundColor: c.ink }, disabled && s.dim]} accessibilityRole="button">
      <Text style={[s.bold, { color: c.bg }]}>{label}</Text>
    </Pressable>
  );
}

function kindLabel(kind: string): string {
  return (
    { payment: 'Payment', refund: 'Refund', declined: 'Declined', transfer_in: 'Money in', transfer_out: 'Transfer out', withdrawal: 'Cash withdrawal', unknown: 'Transaction' } as Record<string, string>
  )[kind] ?? kind;
}

function usePalette() {
  const dark = useColorScheme() === 'dark';
  return dark
    ? { bg: '#000000', card: '#1b1b1b', ink: '#f2f2f2', mute: '#a6a6a6', line: '#3a3a3a', track: '#262626', mint: '#0d2a1c', mintInk: '#b8f5d0', good: '#7be3a8' }
    : { bg: '#f3f5f3', card: '#ffffff', ink: '#0a0a0a', mute: '#5c5c5c', line: '#d5d9d5', track: '#e2e5e2', mint: '#b8f5d0', mintInk: '#04130b', good: '#0a7a42' };
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16, paddingTop: 8 },
  title: { fontSize: 26, fontWeight: '700', marginBottom: 10 },
  seg: { flexDirection: 'row', borderRadius: 99, padding: 3 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 99, minHeight: 36 },
  segText: { fontSize: 15 },
  bold: { fontWeight: '600' },
  list: { padding: 16, gap: 10 },
  card: { borderRadius: 16, padding: 14, gap: 3 },
  big: { fontSize: 28, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8, marginVertical: 10 },
  btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.5 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' },
  merchant: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  amount: { fontSize: 17, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  empty: { textAlign: 'center', marginTop: 40, paddingHorizontal: 24, lineHeight: 20 },
});

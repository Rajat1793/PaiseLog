import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WaiverMeter } from '../components/WaiverMeter.tsx';
import { natureBuckets, type Account, type Ledger, type NatureBucket, type SpendBreakdown } from '../db/ledger.ts';
import type { WaiverProgress } from '../services/waiverService.ts';
import { Button, Chip, ErrorNotice, colors, layout } from '../ui/controls.tsx';
import { formatWholeRupees, localDate, natureLabels } from '../ui/display.ts';
import { fillMonths, insightPeriods } from '../ui/periods.ts';

const TOP_CATEGORIES = 8;

interface Snapshot {
  waivers: WaiverProgress[];
  natures: Record<NatureBucket, number>;
  breakdown: SpendBreakdown;
}

export function InsightsScreen({ ledger, accounts, onReview }: {
  ledger: Ledger;
  accounts: Account[];
  onReview: () => void;
}) {
  const today = localDate(new Date());
  const periods = useMemo(() => insightPeriods(today), [today]);
  const [periodId, setPeriodId] = useState('twelve');
  const [selected, setSelected] = useState<NatureBucket[]>([...natureBuckets]);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const request = useRef(0);
  const period = periods.find(({ id }) => id === periodId) ?? periods[0];
  const names = new Map(accounts.map(({ id, name }) => [id, name]));

  useEffect(() => {
    const current = ++request.current;
    const range = { from: period.from, through: period.through };
    setError('');
    Promise.all([ledger.waiverProgress(today), ledger.spendByNature(range), ledger.spendBreakdown(range, selected)])
      .then(([waivers, natures, breakdown]) => {
        if (current === request.current) setSnapshot({ waivers, natures, breakdown });
      })
      .catch(() => {
        if (current === request.current) setError('Paisalog could not load insights. Switch tabs and try again.');
      });
  }, [ledger, today, period.from, period.through, selected]);

  function toggle(nature: NatureBucket) {
    setSelected((previous) => {
      if (!previous.includes(nature)) return natureBuckets.filter((item) => item === nature || previous.includes(item));
      return previous.length === 1 ? previous : previous.filter((item) => item !== nature);
    });
  }

  const months = snapshot ? fillMonths(snapshot.breakdown.months, period.from, period.through) : [];
  const peakMonth = Math.max(1, ...months.map(({ totalPaise }) => totalPaise));
  const categories = snapshot?.breakdown.categories.slice(0, TOP_CATEGORIES) ?? [];
  const peakCategory = Math.max(1, ...categories.map(({ totalPaise }) => totalPaise));
  const untagged = snapshot?.natures.untagged ?? 0;

  return (
    <ScrollView contentContainerStyle={layout.content}>
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Insights</Text>
        <Text style={layout.muted}>Card fee-waiver progress and where your money goes.</Text>
      </View>
      {error !== '' && <ErrorNotice message={error} />}
      {!snapshot ? <ActivityIndicator color={colors.teal} size="large" /> : <>
        <Text accessibilityRole="header" style={layout.subhead}>Fee waivers</Text>
        {snapshot.waivers.length === 0
          ? <Text style={layout.muted}>No waiver targets yet. Add a credit card's annual spend target in Cards.</Text>
          : snapshot.waivers.map((progress) => <WaiverMeter key={progress.accountId}
            name={names.get(progress.accountId) ?? progress.accountId} progress={progress} />)}

        <Text accessibilityRole="header" style={layout.subhead}>Spending by nature</Text>
        <View style={layout.row}>
          {periods.map(({ id, label }) => <Chip key={id} label={label} selected={id === periodId}
            onPress={() => setPeriodId(id)} />)}
        </View>
        <View style={layout.row}>
          {natureBuckets.map((nature) => <Chip key={nature} selected={selected.includes(nature)}
            label={`${natureLabels[nature]} ${formatWholeRupees(snapshot.natures[nature])}`}
            onPress={() => toggle(nature)} />)}
        </View>
        <View style={layout.card}>
          <Text style={layout.muted}>{period.label}: {selected.map((nature) => natureLabels[nature]).join(' + ')}</Text>
          <Text style={styles.total}>{formatWholeRupees(snapshot.breakdown.totalPaise)}</Text>
          {untagged > 0 && <>
            <Text style={layout.muted}>
              {formatWholeRupees(untagged)} of spending in this period is untagged. Tag it to separate fixed costs from one-off spikes.
            </Text>
            <Button label="Review untagged expenses" secondary onPress={onReview} />
          </>}
        </View>

        <View style={layout.card}>
          <Text style={layout.subhead}>By month</Text>
          {months.length === 0 ? <Text style={layout.muted}>No matching expenses.</Text>
            : months.map(({ month, totalPaise }) => (
              <Bar key={month} label={month} amount={totalPaise} share={totalPaise / peakMonth} />
            ))}
        </View>

        <View style={layout.card}>
          <Text style={layout.subhead}>Top categories</Text>
          {categories.length === 0 ? <Text style={layout.muted}>No matching expenses.</Text>
            : categories.map(({ category, totalPaise }) => (
              <Bar key={category} label={category} amount={totalPaise} share={totalPaise / peakCategory} />
            ))}
        </View>
      </>}
    </ScrollView>
  );
}

function Bar({ label, amount, share }: { label: string; amount: number; share: number }) {
  return (
    <View style={styles.bar} accessible accessibilityLabel={`${label}: ${formatWholeRupees(amount)}`}>
      <View style={[layout.row, styles.between]}>
        <Text style={[layout.text, styles.shrink]} numberOfLines={1}>{label}</Text>
        <Text style={layout.text}>{formatWholeRupees(amount)}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.max(share * 100, amount > 0 ? 1 : 0)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  total: { fontSize: 28, fontWeight: '700', color: colors.ink },
  bar: { gap: 4 },
  between: { justifyContent: 'space-between', flexWrap: 'nowrap' },
  shrink: { flexShrink: 1 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.tint, overflow: 'hidden' },
  fill: { height: 8, backgroundColor: colors.teal },
});

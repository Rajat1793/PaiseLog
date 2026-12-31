import { StyleSheet, Text, View } from 'react-native';
import type { WaiverProgress } from '../services/waiverService.ts';
import { colors, layout } from '../ui/controls.tsx';
import { formatWholeRupees } from '../ui/display.ts';

const statusText = { met: 'Waiver met', on_track: 'On track', behind: 'Behind pace' } as const;

export function WaiverMeter({ name, progress }: { name: string; progress: WaiverProgress }) {
  const behind = progress.status === 'behind';
  const filled = Math.min(100, (progress.spentPaise / progress.targetPaise) * 100);
  const expected = Math.min(100, (progress.expectedToDatePaise / progress.targetPaise) * 100);
  const gap = Math.abs(progress.aheadByPaise);
  const monthGap = Math.abs(progress.monthDeltaPaise);
  return (
    <View style={layout.card} accessible accessibilityLabel={`${name} waiver: ${statusText[progress.status]}, ${formatWholeRupees(progress.spentPaise)} of ${formatWholeRupees(progress.targetPaise)} spent`}>
      <View style={[layout.row, styles.between]}>
        <Text style={[layout.subhead, styles.shrink]}>{name}</Text>
        <Text style={[styles.pill, behind ? styles.pillBehind : styles.pillGood]}>{statusText[progress.status]}</Text>
      </View>
      <Text style={styles.amount}>
        {formatWholeRupees(progress.spentPaise)}
        <Text style={layout.muted}> of {formatWholeRupees(progress.targetPaise)}</Text>
      </Text>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${filled}%` }, behind && styles.fillBehind]} />
        {progress.status !== 'met' && <View style={[styles.marker, { left: `${expected}%` }]} />}
      </View>
      <Text style={layout.muted}>Fee year {progress.start} to {progress.end} / {progress.daysLeft} days left</Text>
      {progress.status === 'met' ? (
        <Text style={layout.text}>Target reached. Further spend on this card no longer affects the waiver.</Text>
      ) : (
        <>
          <Text style={layout.text}>
            {formatWholeRupees(progress.remainingPaise)} to go: about {formatWholeRupees(progress.requiredPerMonthPaise)} a month.
          </Text>
          <Text style={[layout.text, behind && styles.warn]}>
            {progress.aheadByPaise >= 0 ? 'Ahead of' : 'Behind'} schedule by {formatWholeRupees(gap)}; on this pace you reach {formatWholeRupees(progress.projectedPaise)}.
          </Text>
        </>
      )}
      <Text style={layout.muted}>
        This month {formatWholeRupees(progress.monthSpentPaise)}: {formatWholeRupees(monthGap)} {progress.monthDeltaPaise >= 0 ? 'above' : 'below'} the {formatWholeRupees(progress.monthlyPacePaise)} monthly pace.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  between: { justifyContent: 'space-between', flexWrap: 'nowrap' },
  shrink: { flexShrink: 1 },
  amount: { fontSize: 24, fontWeight: '700', color: colors.ink },
  pill: { overflow: 'hidden', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, fontSize: 13, fontWeight: '700' },
  pillGood: { backgroundColor: colors.tint, color: colors.teal },
  pillBehind: { backgroundColor: colors.amberTint, color: colors.amberInk },
  track: { height: 12, borderRadius: 6, backgroundColor: colors.tint, overflow: 'hidden' },
  fill: { height: 12, backgroundColor: colors.teal },
  fillBehind: { backgroundColor: colors.amber },
  marker: { position: 'absolute', top: 0, width: 2, height: 12, marginLeft: -1, backgroundColor: colors.ink },
  warn: { color: colors.amberInk },
});

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import {
  scopes, spendNatures, type Account, type Ledger, type Scope, type SpendNature, type Transaction,
} from '../db/ledger.ts';
import { Button, Chip, ChoiceField, ErrorNotice, colors, layout } from '../ui/controls.tsx';
import { formatRupees, natureLabels, scopeLabels } from '../ui/display.ts';

export const HIGH_VALUE_PAISE = 500_000;

type QueueFilter = 'high' | 'all';

interface QueueState {
  total: number;
  item?: Transaction;
  others: number;
}

export function ReviewScreen({ ledger, accounts, onBusyChange }: {
  ledger: Ledger;
  accounts: Account[];
  onBusyChange: (busy: boolean) => void;
}) {
  const [filter, setFilter] = useState<QueueFilter>('high');
  const [offset, setOffset] = useState(0);
  const [queue, setQueue] = useState<QueueState>();
  const [nature, setNature] = useState<SpendNature>();
  const [scope, setScope] = useState<Scope | null>(null);
  const [accountId, setAccountId] = useState('');
  const [applyToCategory, setApplyToCategory] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const request = useRef(0);
  const choices = accounts.map(({ id, name }) => ({ value: id, label: name }));

  const load = useCallback(async (start: number) => {
    const current = ++request.current;
    setError('');
    try {
      const minAmountPaise = filter === 'high' ? HIGH_VALUE_PAISE : 0;
      let page = await ledger.reviewQueue({ minAmountPaise, limit: 1, offset: start });
      if (!page.items.length && start > 0) {
        start = 0;
        page = await ledger.reviewQueue({ minAmountPaise, limit: 1, offset: 0 });
      }
      const [item] = page.items;
      const others = item?.category ? await ledger.countUntagged(item.category) - 1 : 0;
      if (current !== request.current) return;
      setOffset(start);
      setQueue({ total: page.total, item, others });
      setNature(undefined);
      setScope(null);
      setAccountId(item?.accountId ?? '');
      setApplyToCategory(false);
    } catch {
      if (current === request.current) setError('Paisalog could not load the review queue. Switch tabs and try again.');
    }
  }, [ledger, filter]);

  useEffect(() => { void load(0); }, [load]);

  async function save() {
    const item = queue?.item;
    if (locked.current || !item) return;
    if (!nature) {
      setError('Choose Fixed, Variable, or One-off.');
      return;
    }
    locked.current = true;
    setSaving(true);
    onBusyChange(true);
    setError('');
    try {
      const updated = await ledger.classifyExpense(item.id, {
        spendNature: nature, scope,
        ...(accountId && accountId !== item.accountId ? { accountId } : {}),
      }, { applyToCategory });
      setNotice(updated === 1 ? 'Tagged 1 expense.' : `Tagged ${updated} expenses.`);
      await load(offset);
    } catch {
      setError('Paisalog could not save the tag. Try again.');
    } finally {
      locked.current = false;
      setSaving(false);
      onBusyChange(false);
    }
  }

  const item = queue?.item;
  const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? id;

  return (
    <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Review</Text>
        <Text style={layout.muted}>Tag untagged expenses, largest first, and fix the card they were paid with.</Text>
      </View>
      <View style={layout.row}>
        <Chip label="₹5,000 and above" selected={filter === 'high'} disabled={saving}
          onPress={() => { setNotice(''); setFilter('high'); }} />
        <Chip label="All untagged" selected={filter === 'all'} disabled={saving}
          onPress={() => { setNotice(''); setFilter('all'); }} />
      </View>
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={layout.text}>{notice}</Text>}
      {error !== '' && <ErrorNotice message={error} />}
      {!queue ? <ActivityIndicator color={colors.teal} size="large" /> : !item ? (
        <View style={layout.card}>
          <Text style={layout.subhead}>All caught up</Text>
          <Text style={layout.muted}>
            {filter === 'high' ? 'No untagged expenses of ₹5,000 or more. Choose All untagged to review smaller ones.'
              : 'Every expense has a spend nature.'}
          </Text>
        </View>
      ) : (
        <>
          <Text style={layout.muted}>{offset + 1} of {queue.total} to review</Text>
          <View style={layout.card}>
            <Text style={layout.subhead}>{formatRupees(item.amountPaise)} / {item.category}</Text>
            <Text style={layout.muted}>{item.occurredOn} / recorded on {accountName(item.accountId)}</Text>
            {item.note !== '' && <Text style={layout.text}>{item.note}</Text>}
          </View>
          <Text style={layout.muted}>Spend nature</Text>
          <View style={layout.row}>
            {spendNatures.map((value) => <Chip key={value} label={natureLabels[value]} disabled={saving}
              selected={nature === value} onPress={() => { setError(''); setNature(value); }} />)}
          </View>
          <Text style={layout.muted}>Scope (optional)</Text>
          <View style={layout.row}>
            {scopes.map((value) => <Chip key={value} label={scopeLabels[value]} disabled={saving}
              selected={scope === value} onPress={() => setScope(scope === value ? null : value)} />)}
          </View>
          <ChoiceField label="Paid with" options={choices} value={accountId} onChange={setAccountId} disabled={saving} />
          {queue.others > 0 && <Chip disabled={saving} selected={applyToCategory}
            label={`Also tag ${queue.others} other untagged "${item.category}" ${queue.others === 1 ? 'expense' : 'expenses'} (account unchanged)`}
            onPress={() => setApplyToCategory(!applyToCategory)} />}
          <Button label={saving ? 'Saving...' : 'Save tag'} disabled={saving} onPress={save} />
          <View style={layout.row}>
            <Button label="Skip" secondary disabled={saving || offset + 1 >= queue.total}
              onPress={() => { setNotice(''); void load(offset + 1); }} />
            {offset > 0 && <Button label="Back to first" secondary disabled={saving}
              onPress={() => { setNotice(''); void load(0); }} />}
          </View>
        </>
      )}
    </ScrollView>
  );
}

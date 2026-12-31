import { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { MAX_ACCOUNT_NAME_LENGTH, type Account, type Ledger } from '../db/ledger.ts';
import type { WaiverGoal } from '../services/waiverService.ts';
import { Button, ChoiceField, ErrorNotice, Field, layout } from '../ui/controls.tsx';
import { formatRupees } from '../ui/display.ts';
import { parseDayMonth, parseRupees } from '../ui/entry.ts';

const pad = (value: number) => String(value).padStart(2, '0');

export function CardsScreen({ ledger, accounts, onAccountsChanged, onBusyChange }: {
  ledger: Ledger;
  accounts: Account[];
  onAccountsChanged: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [accountId, setAccountId] = useState(() => accounts.find(({ kind }) => kind === 'credit')?.id ?? accounts[0]?.id ?? '');
  const [name, setName] = useState('');
  const [goals, setGoals] = useState<WaiverGoal[]>([]);
  const [target, setTarget] = useState('');
  const [start, setStart] = useState('01-04');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const account = accounts.find(({ id }) => id === accountId);
  const goal = goals.find((item) => item.accountId === accountId);

  useEffect(() => {
    ledger.listWaiverGoals().then(setGoals, () => setError('Paisalog could not load waiver targets.'));
  }, [ledger]);

  useEffect(() => {
    setName(account?.name ?? '');
    setTarget(goal ? formatRupees(goal.annualTargetPaise).replace(/[^\d.]/g, '') : '');
    setStart(goal ? `${pad(goal.yearStartDay)}-${pad(goal.yearStartMonth)}` : '01-04');
  }, [account?.name, goal]);

  async function run(work: () => Promise<string>) {
    if (locked.current) return;
    locked.current = true;
    setSaving(true);
    onBusyChange(true);
    setError('');
    setNotice('');
    Keyboard.dismiss();
    try {
      setNotice(await work());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Paisalog could not save the change.');
    } finally {
      locked.current = false;
      setSaving(false);
      onBusyChange(false);
    }
  }

  const saveName = () => run(async () => {
    await ledger.renameAccount(accountId, name);
    await onAccountsChanged();
    return 'Name saved.';
  });

  const saveGoal = () => run(async () => {
    const { day, month } = parseDayMonth(start);
    await ledger.setWaiverGoal({ accountId, annualTargetPaise: parseRupees(target), yearStartMonth: month, yearStartDay: day });
    setGoals(await ledger.listWaiverGoals());
    return 'Waiver target saved. See progress in Insights.';
  });

  const removeGoal = () => run(async () => {
    await ledger.removeWaiverGoal(accountId);
    setGoals(await ledger.listWaiverGoals());
    return 'Waiver target removed.';
  });

  return (
    <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Cards</Text>
        <Text style={layout.muted}>Name your accounts and set credit-card fee-waiver targets. Names stay on this device.</Text>
      </View>
      <ChoiceField label="Account" value={accountId} disabled={saving}
        options={accounts.map(({ id, name: label }) => ({ value: id, label }))}
        onChange={(value) => { setNotice(''); setError(''); setAccountId(value); }} />
      <View style={layout.card}>
        <Field label="Name" value={name} onChangeText={setName} editable={!saving}
          maxLength={MAX_ACCOUNT_NAME_LENGTH} autoCapitalize="words" />
        <Button label="Save name" disabled={saving || name.trim() === account?.name} onPress={saveName} />
      </View>
      {account?.kind === 'credit' ? (
        <View style={layout.card}>
          <Text style={layout.subhead}>Annual fee waiver</Text>
          <Text style={layout.muted}>
            Expenses on this card count toward the target. Bill payments and other transfers do not, and refunds are not subtracted.
          </Text>
          <Field label="Annual spend target (INR)" value={target} onChangeText={setTarget} editable={!saving}
            keyboardType="decimal-pad" placeholder="200000" maxLength={16} />
          <Field label="Fee year starts (DD-MM)" value={start} onChangeText={setStart} editable={!saving}
            keyboardType="numbers-and-punctuation" placeholder="01-04" maxLength={5} />
          <Button label={goal ? 'Update target' : 'Save target'} disabled={saving} onPress={saveGoal} />
          {goal && <Button label="Remove target" secondary disabled={saving} onPress={removeGoal} />}
        </View>
      ) : (
        <Text style={layout.muted}>Waiver targets are available for credit cards only.</Text>
      )}
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={layout.text}>{notice}</Text>}
      {error !== '' && <ErrorNotice message={error} />}
    </ScrollView>
  );
}

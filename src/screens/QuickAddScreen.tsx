import { useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { spendNatures, type Account, type FlowType, type Ledger } from '../db/ledger.ts';
import { CASH_ACCOUNT_ID } from '../db/seedCards.ts';
import { Button, Chip, ChoiceField, ErrorNotice, Field, layout } from '../ui/controls.tsx';
import { flowLabels, formatRupees, localDate, natureLabels } from '../ui/display.ts';
import { buildTransaction, type EntryDraft } from '../ui/entry.ts';

const flows: FlowType[] = ['expense', 'income', 'transfer'];
const presets = {
  expense: ['Food', 'Groceries', 'Transport', 'Bills'],
  income: ['Salary', 'Refund', 'Other income'],
};

export function QuickAddScreen({ ledger, accounts, onBusyChange, onSaved }: {
  ledger: Ledger;
  accounts: Account[];
  onBusyChange: (busy: boolean) => void;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState<EntryDraft>(() => ({
    flowType: 'expense', amount: '', occurredOn: localDate(new Date()), accountId: CASH_ACCOUNT_ID,
    destinationAccountId: '', category: '', note: '', spendNature: '',
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const choices = accounts.map(({ id, name }) => ({ value: id, label: name }));

  function change<K extends keyof EntryDraft>(key: K, value: EntryDraft[K]) {
    setError('');
    setDraft((previous) => ({
      ...previous, [key]: value,
      ...(key === 'accountId' && value === previous.destinationAccountId ? { destinationAccountId: '' } : {}),
      ...(key === 'flowType' && value !== previous.flowType ? { category: '' } : {}),
    }));
  }

  async function save() {
    if (locked.current) return;
    setError('');
    let input;
    try {
      input = buildTransaction(draft);
    } catch (validation) {
      setError(validation instanceof Error ? validation.message : 'Check the transaction details.');
      return;
    }
    locked.current = true;
    setSaving(true);
    onBusyChange(true);
    Keyboard.dismiss();
    try {
      await ledger.addTransaction(input);
    } catch {
      setError('Paisalog could not save the transaction. Your entry is still here; try saving again.');
      return;
    } finally {
      locked.current = false;
      setSaving(false);
      onBusyChange(false);
    }
    onSaved(`${flowLabels[input.flowType]} saved: ${formatRupees(input.amountPaise)}.`);
  }

  return (
    <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Quick add</Text>
        <Text style={layout.muted}>Record an expense, income, or a move between accounts.</Text>
      </View>
      <View style={layout.row}>
        {flows.map((flow) => <Chip key={flow} label={flowLabels[flow]} selected={draft.flowType === flow} disabled={saving}
          onPress={() => { if (!locked.current) change('flowType', flow); }} />)}
      </View>
      <View style={layout.card}>
        <Field label="Amount (INR)" value={draft.amount} onChangeText={(value) => change('amount', value)}
          editable={!saving} keyboardType="decimal-pad" placeholder="0.00" maxLength={18} autoFocus />
        {draft.flowType === 'transfer' ? (
          <>
            <ChoiceField label="From account" options={choices} value={draft.accountId}
              onChange={(value) => change('accountId', value)} disabled={saving} />
            <ChoiceField label="To account" options={choices.filter(({ value }) => value !== draft.accountId)}
              value={draft.destinationAccountId} onChange={(value) => change('destinationAccountId', value)} disabled={saving} />
            <Text style={layout.muted}>Transfers do not count toward spending.</Text>
          </>
        ) : (
          <>
            <Field label="Category" value={draft.category} onChangeText={(value) => change('category', value)}
              editable={!saving} autoCapitalize="sentences" maxLength={80} />
            <View style={layout.row}>
              {presets[draft.flowType].map((category) => <Chip key={category} label={category} disabled={saving}
                selected={draft.category === category} onPress={() => {
                  if (!locked.current) {
                    change('category', category);
                    Keyboard.dismiss();
                  }
                }} />)}
            </View>
            {draft.flowType === 'expense' && <>
              <Text style={layout.muted}>Spend nature (optional; untagged expenses appear in Review)</Text>
              <View style={layout.row}>
                {spendNatures.map((nature) => <Chip key={nature} label={natureLabels[nature]} disabled={saving}
                  selected={draft.spendNature === nature} onPress={() => {
                    if (!locked.current) change('spendNature', draft.spendNature === nature ? '' : nature);
                  }} />)}
              </View>
            </>}
          </>
        )}
        {error !== '' && <ErrorNotice message={error} />}
        <Button label={saving ? 'Saving...' : `Save ${draft.flowType}`} disabled={saving} onPress={save} />
      </View>
      <View style={layout.card}>
        {draft.flowType !== 'transfer' && <ChoiceField label="Account" options={choices} value={draft.accountId}
          onChange={(value) => change('accountId', value)} disabled={saving} />}
        <Field label="Date" value={draft.occurredOn} onChangeText={(value) => change('occurredOn', value)}
          editable={!saving} placeholder="YYYY-MM-DD" maxLength={10} autoCorrect={false} />
        <Field label="Note (optional)" value={draft.note} onChangeText={(value) => change('note', value)}
          editable={!saving} maxLength={1000} multiline />
      </View>
    </ScrollView>
  );
}

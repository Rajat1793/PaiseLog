import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, FlatList, Keyboard, StyleSheet, Text, View } from 'react-native';
import type { Account, FlowType, Ledger, LedgerFilters, Transaction } from '../db/ledger.ts';
import { Button, Chip, ChoiceField, ErrorNotice, Field, colors, layout } from '../ui/controls.tsx';
import { flowLabels, formatRupees, natureLabels, scopeLabels } from '../ui/display.ts';
import { appliedFilters } from '../ui/entry.ts';

const flows: FlowType[] = ['expense', 'income', 'transfer'];
const PAGE_SIZE = 40;

export function LedgerScreen({ ledger, accounts, notice }: {
  ledger: Ledger;
  accounts: Account[];
  notice: string;
}) {
  const [filters, setFilters] = useState<LedgerFilters>({});
  const [draft, setDraft] = useState<LedgerFilters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [filterError, setFilterError] = useState('');
  const [categoryChoices, setCategoryChoices] = useState<string[]>([]);
  const [categoryError, setCategoryError] = useState(false);
  const [categoryAttempt, setCategoryAttempt] = useState(0);
  const accountNames = new Map(accounts.map(({ id, name }) => [id, name]));
  const active = [
    filters.flowType && flowLabels[filters.flowType],
    filters.accountId && accountNames.get(filters.accountId),
    filters.category,
    filters.from && `From ${filters.from}`,
    filters.through && `Through ${filters.through}`,
  ].filter(Boolean).join(' / ');

  useEffect(() => {
    let current = true;
    ledger.listCategories().then((categories) => {
      if (current) setCategoryChoices(categories);
    }).catch(() => {
      if (current) setCategoryError(true);
    });
    return () => { current = false; };
  }, [ledger, categoryAttempt]);

  function change<K extends keyof LedgerFilters>(key: K, value: LedgerFilters[K]) {
    setFilterError('');
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  function apply() {
    try {
      const next = appliedFilters(draft);
      if (filterKey(next) !== filterKey(filters)) setFilters(next);
      setShowFilters(false);
      Keyboard.dismiss();
    } catch (error) {
      setFilterError(error instanceof Error ? error.message : 'Check the filter dates.');
    }
  }

  const header = (
    <View style={layout.stack}>
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Ledger</Text>
        <Text style={layout.muted}>Expenses, income, and transfers saved on this device.</Text>
      </View>
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      <View style={layout.row}>
        <Button label={showFilters ? 'Hide filters' : 'Filters'} secondary
          onPress={() => {
            setDraft(filters);
            setFilterError('');
            setShowFilters(!showFilters);
          }} />
        {active !== '' && <Button label="Clear filters" secondary onPress={() => {
          setDraft({});
          setFilters({});
          setFilterError('');
          setShowFilters(false);
        }} />}
      </View>
      <Text style={layout.muted}>{active || 'All transactions'}</Text>
      {showFilters && (
        <View style={layout.card}>
          <Text style={layout.subhead}>Filter transactions</Text>
          <View style={layout.row}>
            <Chip label="All types" selected={draft.flowType === undefined} onPress={() => change('flowType', undefined)} />
            {flows.map((flow) => <Chip key={flow} label={flowLabels[flow]} selected={draft.flowType === flow}
              onPress={() => change('flowType', flow)} />)}
          </View>
          <ChoiceField label="Account filter" value={draft.accountId ?? ''} onChange={(value) => change('accountId', value || undefined)}
            options={[{ value: '', label: 'All accounts' }, ...accounts.map(({ id, name }) => ({ value: id, label: name }))]} />
          <ChoiceField label="Category filter" value={draft.category ?? ''} onChange={(value) => change('category', value || undefined)}
            options={[{ value: '', label: 'All categories' }, ...categoryChoices.map((category) => ({ value: category, label: category }))]} />
          {categoryError && <>
            <ErrorNotice message="Could not load categories." />
            <Button label="Retry categories" secondary onPress={() => {
              setCategoryError(false);
              setCategoryAttempt((attempt) => attempt + 1);
            }} />
          </>}
          <Field label="From date" value={draft.from ?? ''} onChangeText={(value) => change('from', value)}
            placeholder="YYYY-MM-DD" maxLength={10} autoCorrect={false} />
          <Field label="Through date" value={draft.through ?? ''} onChangeText={(value) => change('through', value)}
            placeholder="YYYY-MM-DD" maxLength={10} autoCorrect={false} />
          {filterError !== '' && <ErrorNotice message={filterError} />}
          <Button label="Apply filters" onPress={apply} />
        </View>
      )}
    </View>
  );

  return <LedgerResults key={filterKey(filters)} ledger={ledger} filters={filters}
    accountNames={accountNames} header={header} filtered={active !== ''} />;
}

function filterKey(filters: LedgerFilters) {
  return JSON.stringify([filters.flowType, filters.accountId, filters.category, filters.from, filters.through]);
}

function LedgerResults({ ledger, filters, accountNames, header, filtered }: {
  ledger: Ledger;
  filters: LedgerFilters;
  accountNames: Map<string, string>;
  header: ReactElement;
  filtered: boolean;
}) {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [total, setTotal] = useState<number>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState('');
  const [nextError, setNextError] = useState('');
  const [retry, setRetry] = useState(0);
  const paging = useRef(false);
  const showTotal = filters.flowType === undefined || filters.flowType === 'expense';

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    Promise.all([
      ledger.listTransactions({ ...filters, limit: PAGE_SIZE + 1 }),
      showTotal ? ledger.expenseTotal(filters) : Promise.resolve(undefined),
    ]).then(([page, expenseTotal]) => {
      if (!current) return;
      setRows(page.slice(0, PAGE_SIZE));
      setHasMore(page.length > PAGE_SIZE);
      setTotal(expenseTotal);
    }).catch(() => {
      if (current) setError('Paisalog could not load your ledger.');
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [ledger, filters, showTotal, retry]);

  async function loadMore() {
    if (paging.current) return;
    paging.current = true;
    setMoreLoading(true);
    setNextError('');
    try {
      const page = await ledger.listTransactions({ ...filters, offset: rows.length, limit: PAGE_SIZE + 1 });
      setRows((previous) => [...previous, ...page.slice(0, PAGE_SIZE)]);
      setHasMore(page.length > PAGE_SIZE);
    } catch {
      setNextError('Could not load more transactions.');
    } finally {
      paging.current = false;
      setMoreLoading(false);
    }
  }

  return (
    <FlatList data={rows} keyExtractor={(row) => String(row.id)} contentContainerStyle={layout.content}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={layout.stack}>
          {header}
          {!loading && total !== undefined && <View style={styles.total}>
            <Text style={layout.muted}>{filtered ? 'Expenses matching filters' : 'Total expenses'}</Text>
            <Text style={styles.totalValue} accessibilityLiveRegion="polite">{formatRupees(total)}</Text>
          </View>}
        </View>
      }
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      renderItem={({ item }) => (
        <View style={styles.transaction}>
          <View style={layout.row}>
            <Text style={[styles.transactionTitle, styles.stretch]}>{item.category ?? flowLabels[item.flowType]}</Text>
            <Text style={[styles.transactionTitle, item.flowType === 'income' && styles.income]}>
              {item.flowType === 'income' ? '+' : item.flowType === 'expense' ? '-' : ''}{formatRupees(item.amountPaise)}
            </Text>
          </View>
          <Text style={layout.muted}>
            {item.occurredOn} / {flowLabels[item.flowType]} / {accountNames.get(item.accountId) ?? item.accountId}
            {item.destinationAccountId === null ? '' : ` \u2192 ${accountNames.get(item.destinationAccountId) ?? item.destinationAccountId}`}
          </Text>
          {item.spendNature !== null && <Text style={styles.tag}>
            {natureLabels[item.spendNature]}{item.scope === null ? '' : ` / ${scopeLabels[item.scope]}`}
          </Text>}
          {item.note !== '' && <Text style={layout.text}>{item.note}</Text>}
        </View>
      )}
      ListEmptyComponent={
        loading ? <ActivityIndicator color={colors.teal} accessibilityLabel="Loading ledger" /> :
          error !== '' ? <View style={layout.stack}>
            <ErrorNotice message={error} />
            <Button label="Retry ledger" secondary onPress={() => setRetry((attempt) => attempt + 1)} />
          </View> :
            <View style={layout.card}>
              <Text style={layout.subhead}>{filtered ? 'No matching transactions' : 'No transactions yet'}</Text>
              <Text style={layout.muted}>{filtered ? 'Clear or change the filters to see other entries.' : 'Use Add to record a transaction, or Import to bring in a Monefy export.'}</Text>
            </View>
      }
      ListFooterComponent={hasMore ? <View style={layout.stack}>
        {nextError !== '' && <ErrorNotice message={nextError} />}
        <Button label={moreLoading ? 'Loading...' : 'Load more'} secondary onPress={loadMore} disabled={moreLoading} />
      </View> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  notice: { padding: 10, borderRadius: 9, color: colors.teal, backgroundColor: colors.tint, fontWeight: '600' },
  total: { backgroundColor: colors.tint, borderRadius: 15, padding: 16, gap: 3 },
  totalValue: { color: colors.teal, fontWeight: '700', fontSize: 30 },
  transaction: { backgroundColor: colors.paper, borderRadius: 12, borderColor: colors.line, borderWidth: 1, padding: 13, gap: 4 },
  transactionTitle: { color: colors.ink, fontWeight: '700', fontSize: 16 },
  stretch: { flexGrow: 1, flexShrink: 1 },
  income: { color: colors.teal },
  separator: { height: 8 },
  tag: { alignSelf: 'flex-start', overflow: 'hidden', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, fontWeight: '700', color: colors.teal, backgroundColor: colors.tint },
});

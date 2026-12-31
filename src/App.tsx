import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { openLedger } from './db/client.ts';
import type { Account, Ledger } from './db/ledger.ts';
import { CardsScreen } from './screens/CardsScreen.tsx';
import { ImportScreen } from './screens/ImportScreen.tsx';
import { InsightsScreen } from './screens/InsightsScreen.tsx';
import { LedgerScreen } from './screens/LedgerScreen.tsx';
import { QuickAddScreen } from './screens/QuickAddScreen.tsx';
import { ReviewScreen } from './screens/ReviewScreen.tsx';
import { Button, Chip, ErrorNotice, colors, layout } from './ui/controls.tsx';

const tabs = [
  { id: 'ledger', label: 'Ledger' },
  { id: 'add', label: 'Add' },
  { id: 'insights', label: 'Insights' },
  { id: 'review', label: 'Review' },
  { id: 'cards', label: 'Cards' },
  { id: 'import', label: 'Import' },
] as const;
type Tab = typeof tabs[number]['id'];
type LoadState = { status: 'loading' } | { status: 'error' } |
  { status: 'ready'; ledger: Ledger; accounts: Account[] };

export function App() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('ledger');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    openLedger().then(async (ledger) => {
      const accounts = await ledger.listAccounts();
      if (current) setLoad({ status: 'ready', accounts, ledger });
    }).catch(() => {
      if (current) setLoad({ status: 'error' });
    });
    return () => { current = false; };
  }, [attempt]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busy) return true;
      if (tab === 'ledger') return false;
      setTab('ledger');
      return true;
    });
    return () => subscription.remove();
  }, [busy, tab]);

  async function refreshAccounts() {
    if (load.status !== 'ready') return;
    const accounts = await load.ledger.listAccounts();
    setLoad((previous) => previous.status === 'ready' ? { ...previous, accounts } : previous);
  }

  function showLedger(message: string) {
    setNotice(message);
    setTab('ledger');
  }

  return (
    <SafeAreaProvider>
      <KeyboardAvoidingView style={layout.container} behavior="height">
        <SafeAreaView style={layout.container}>
          <StatusBar barStyle="dark-content" />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.brand}>Paisalog</Text>
            <Text style={styles.tag}>ON-DEVICE LEDGER</Text>
          </View>
          {load.status === 'loading' && <View style={layout.content}>
            <ActivityIndicator color={colors.teal} accessibilityLabel="Opening ledger" />
          </View>}
          {load.status === 'error' && <View style={layout.content}>
            <ErrorNotice message="Paisalog could not open your local ledger." />
            <Button label="Try again" onPress={() => { setLoad({ status: 'loading' }); setAttempt((value) => value + 1); }} />
          </View>}
          {load.status === 'ready' && <>
            <View style={styles.nav}>
              {tabs.map(({ id, label }) => <Chip key={id} label={label} selected={tab === id} disabled={busy}
                onPress={() => {
                  if (tab !== id) { setNotice(''); setTab(id); }
                }} />)}
            </View>
            {tab === 'ledger' && <LedgerScreen ledger={load.ledger} accounts={load.accounts} notice={notice} />}
            {tab === 'add' && <QuickAddScreen ledger={load.ledger} accounts={load.accounts}
              onSaved={showLedger} onBusyChange={setBusy} />}
            {tab === 'insights' && <InsightsScreen ledger={load.ledger} accounts={load.accounts}
              onReview={() => { setNotice(''); setTab('review'); }} />}
            {tab === 'review' && <ReviewScreen ledger={load.ledger} accounts={load.accounts} onBusyChange={setBusy} />}
            {tab === 'cards' && <CardsScreen ledger={load.ledger} accounts={load.accounts}
              onAccountsChanged={refreshAccounts} onBusyChange={setBusy} />}
            {tab === 'import' && <ImportScreen ledger={load.ledger} onDone={showLedger} onBusyChange={setBusy} />}
          </>}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.paper, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 2 },
  brand: { color: colors.teal, fontSize: 22, fontWeight: '800' },
  tag: { color: colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1.2 },
  nav: { ...layout.row, backgroundColor: colors.paper, paddingHorizontal: 20, paddingVertical: 9, borderBottomWidth: 1, borderColor: colors.line },
});

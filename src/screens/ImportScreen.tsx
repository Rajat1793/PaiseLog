import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { Ledger } from '../db/ledger.ts';
import type { MonefyImportOptions } from '../importers/monefyImporter.ts';
import { Button, Chip, ErrorNotice, layout } from '../ui/controls.tsx';

type Preview = Awaited<ReturnType<Ledger['previewMonefy']>>;
type Receipt = Awaited<ReturnType<Ledger['importMonefy']>>;
type Phase = 'picking' | 'previewing' | 'importing';
const dateOptions = [
  { value: undefined, label: 'Auto' },
  { value: 'DMY', label: 'Day first' },
  { value: 'MDY', label: 'Month first' },
] as const;
const delimiters = [{ value: ',', label: 'Comma' }, { value: ';', label: 'Semicolon' }] as const;

export function ImportScreen({ ledger, onBusyChange, onDone }: {
  ledger: Ledger;
  onBusyChange: (busy: boolean) => void;
  onDone: (message: string) => void;
}) {
  const [selection, setSelection] = useState<{ name: string; csv: string }>();
  const [options, setOptions] = useState<MonefyImportOptions>({ delimiter: ',' });
  const [preview, setPreview] = useState<Preview>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<Phase>();
  const locked = useRef(false);
  const busy = phase !== undefined;

  async function run(next: Phase, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPhase(next);
    onBusyChange(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      const fallback = next === 'picking' ? 'Could not open the CSV file.' :
        next === 'previewing' ? 'Could not preview this import.' : 'Could not complete the import.';
      setError(failure instanceof Error && failure.message.startsWith('Monefy') ? failure.message : fallback);
    } finally {
      locked.current = false;
      setPhase(undefined);
      onBusyChange(false);
    }
  }

  function changeOptions(change: Partial<MonefyImportOptions>) {
    if (locked.current) return;
    setOptions((previous) => ({ ...previous, ...change }));
    setPreview(undefined);
    setReceipt(undefined);
    setError('');
  }

  function pick() {
    return run('picking', async () => {
      const result = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (result.canceled) return;
      setSelection(undefined);
      setPreview(undefined);
      setReceipt(undefined);
      const [asset] = result.assets;
      const file = new File(asset.uri);
      let csv: string;
      try {
        if (!/\.csv$/i.test(asset.name)) throw new Error('Monefy import requires a .csv file.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Monefy CSV must be 10 MiB or smaller.');
        csv = await file.text();
      } finally {
        file.delete();
      }
      setSelection({ name: asset.name, csv });
    });
  }

  function previewImport() {
    if (!selection) return;
    return run('previewing', async () => {
      setPreview(undefined);
      setReceipt(undefined);
      setPreview(await ledger.previewMonefy(selection.csv, options));
    });
  }

  function confirmImport() {
    if (!preview?.newRows || !selection) return;
    return run('importing', async () => {
      setReceipt(await ledger.importMonefy(selection.csv, options));
      setPreview(undefined);
      setSelection(undefined);
    });
  }

  return (
    <ScrollView contentContainerStyle={layout.content}>
      <View style={layout.headings}>
        <Text accessibilityRole="header" style={layout.title}>Import Monefy</Text>
        <Text style={layout.muted}>Bring in a complete INR Cash expense export. Files are processed on this device and never uploaded by Paisalog.</Text>
      </View>
      <View style={layout.card}>
        <Button label={phase === 'picking' ? 'Opening...' : 'Choose CSV file'} onPress={pick} disabled={busy} />
        {selection && <Text style={layout.text}>{selection.name}</Text>}
        {selection && <>
          <Text style={layout.subhead}>Date order</Text>
          <View style={layout.row}>
            {dateOptions.map(({ value, label }) => <Chip key={label} label={label} disabled={busy}
              selected={options.dateOrder === value} onPress={() => changeOptions({ dateOrder: value })} />)}
          </View>
          <Text style={layout.subhead}>CSV delimiter</Text>
          <View style={layout.row}>
            {delimiters.map(({ value, label }) => <Chip key={value} label={label} disabled={busy}
              selected={options.delimiter === value} onPress={() => changeOptions({ delimiter: value })} />)}
          </View>
          <Button label={phase === 'previewing' ? 'Checking file...' : 'Preview import'} secondary onPress={previewImport} disabled={busy} />
        </>}
        {error !== '' && <ErrorNotice message={error} />}
      </View>
      {preview && <View style={layout.card}>
        <Text accessibilityRole="header" style={layout.subhead}>Import preview</Text>
        <Text accessibilityLiveRegion="polite" style={layout.text}>
          {`${preview.total} rows: ${preview.newRows} new, ${preview.duplicates} duplicates.`}
        </Text>
        {preview.newRows > 0 ? <Button label={phase === 'importing' ? 'Importing...' : 'Confirm import'}
          disabled={busy} onPress={confirmImport} /> :
          <Text style={layout.muted}>Nothing new to import. Your ledger was not changed.</Text>}
      </View>}
      {receipt && <View style={layout.card}>
        <Text accessibilityRole="header" style={layout.subhead}>Import complete</Text>
        <Text accessibilityLiveRegion="polite" style={layout.text}>
          {`${receipt.inserted} imported, ${receipt.duplicates} duplicates skipped.`}
        </Text>
        <Button label="View ledger" disabled={busy} onPress={() => onDone(`Import complete: ${receipt.inserted} added.`)} />
      </View>}
    </ScrollView>
  );
}

import { useState } from 'react';
import {
  FlatList, Keyboard, Modal, Pressable, StyleSheet, Text, TextInput, View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const colors = {
  surface: '#F7F9F8',
  paper: '#FFFFFF',
  ink: '#1F2937',
  muted: '#4B5863',
  teal: '#0E7A6D',
  tint: '#E3F3EF',
  line: '#C8D6D2',
  danger: '#9C2222',
  amber: '#F59E0B',
  amberTint: '#FEF3C7',
  amberInk: '#8A4B08',
};

export const layout = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  content: { padding: 20, gap: 16 },
  stack: { gap: 10 },
  headings: { gap: 5 },
  card: { padding: 16, gap: 12, backgroundColor: colors.paper, borderRadius: 16, borderColor: colors.line, borderWidth: 1 },
  title: { fontSize: 27, fontWeight: '700', color: colors.ink },
  subhead: { fontSize: 18, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
});

export function Button({ label, onPress, disabled, secondary }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, secondary && styles.secondary, (disabled || pressed) && styles.dim]}>
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, disabled }: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} onPress={onPress}
      disabled={disabled} style={[styles.chip, selected && styles.selected, disabled && styles.dim]}>
      <Text style={[styles.label, selected && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={styles.input} accessibilityLabel={label} placeholderTextColor={colors.muted} {...props} />
    </View>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>;
}

export interface Choice {
  value: string;
  label: string;
}

export function ChoiceField({ label, options, value, onChange, disabled = false }: {
  label: string;
  options: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value)?.label ?? 'Select';
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${current}`}
        accessibilityState={{ disabled, expanded: open }}
        onPress={() => { Keyboard.dismiss(); setOpen(true); }} disabled={disabled}
        style={[styles.input, styles.select, disabled && styles.dim]}>
        <Text style={layout.text}>{current}</Text>
        <Text style={layout.muted} importantForAccessibility="no">{'\u25BE'}</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={[layout.container, layout.content]}>
          <Text accessibilityRole="header" style={layout.title}>{label}</Text>
          <FlatList data={options} keyExtractor={(option) => option.value}
            renderItem={({ item }) => (
              <Pressable accessibilityRole="button" accessibilityState={{ selected: item.value === value }}
                style={[styles.option, item.value === value && styles.selected]}
                onPress={() => { onChange(item.value); setOpen(false); }}>
                <Text style={layout.text}>{item.label}</Text>
              </Pressable>
            )} />
          <Button label="Cancel" secondary onPress={() => setOpen(false)} />
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 15, paddingVertical: 12, justifyContent: 'center', alignItems: 'center', borderRadius: 11, backgroundColor: colors.teal },
  buttonText: { color: colors.paper, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  secondary: { backgroundColor: colors.tint },
  secondaryText: { color: colors.teal },
  dim: { opacity: 0.62 },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 7, borderColor: colors.line, borderWidth: 1, borderRadius: 20, backgroundColor: colors.paper },
  selected: { backgroundColor: colors.tint, borderColor: colors.teal },
  field: { gap: 5 },
  label: { fontSize: 14, fontWeight: '600', color: colors.ink },
  input: { minHeight: 48, borderRadius: 10, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: colors.paper, color: colors.ink, fontSize: 16 },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  option: { minHeight: 50, padding: 12, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  error: { fontSize: 14, color: colors.danger, fontWeight: '600' },
});

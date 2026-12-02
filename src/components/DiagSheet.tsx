import React, { useEffect, useState } from 'react';
import { Modal, View, Text, ScrollView, TouchableOpacity, Share, StyleSheet, Platform, Alert } from 'react-native';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { diagBundle, diagRecent } from '../lib/diag';
import { fonts, palette, radii, stageSurfaces, PRESS_OPACITY, controlChip } from '../theme';

// The audio pipeline's recent events (lib/diag), readable and shareable from
// the phone — for testers, without adb. Opened by a long-press on the scene's
// status; holds event names, ids, states and timings only (no transcript or
// script text). Snapshotted on open, so it costs nothing while hidden.
export default function DiagSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [lines, setLines] = useState<string[]>([]);
  const refresh = () => setLines(diagRecent().reverse());
  useEffect(() => { if (open) refresh(); }, [open]);
  const share = () => { Share.share({ message: diagRecent().join('\n') }).catch(() => {}); };
  // The log plus the last recorded lines, as one .zip (AirDrop it to a Mac).
  const [bundling, setBundling] = useState(false);
  const shareWithAudio = async () => {
    if (bundling) return;
    setBundling(true);
    try {
      const uri = await diagBundle();
      await Sharing.shareAsync(uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Reherza diagnostics' });
    } catch (e) {
      Alert.alert("Couldn't prepare the diagnostics", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBundling(false);
    }
  };
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} accessibilityLabel="Close diagnostics" />
      <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
        <View style={styles.row}>
          <Text style={styles.title}>Audio diagnostics</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={refresh} style={styles.chip} accessibilityRole="button"><Text style={styles.chipText}>Refresh</Text></TouchableOpacity>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={share} style={styles.chip} accessibilityRole="button"><Text style={styles.chipText}>Share</Text></TouchableOpacity>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void shareWithAudio()} disabled={bundling} style={[styles.chip, { backgroundColor: palette.blue }]} accessibilityRole="button"><Text style={styles.chipText}>{bundling ? 'Preparing…' : 'Share with audio'}</Text></TouchableOpacity>
          </View>
        </View>
        <Text style={styles.help}>Newest first. Share sends these lines as text; they contain no script or transcript text. Share with audio sends a .zip of the log plus your last 12 recorded lines (your voice).</Text>
        <ScrollView style={{ marginTop: 10 }}>
          {lines.length ? lines.map((l, i) => <Text key={i} style={styles.line} selectable>{l}</Text>) : <Text style={styles.help}>No events yet.</Text>}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { backgroundColor: stageSurfaces.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, maxHeight: '80%' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: fonts.heavy, fontSize: 17, color: palette.white },
  help: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: stageSurfaces.onDarkMuted, marginTop: 4 },
  chip: { ...controlChip, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: radii.pill },
  chipText: { fontFamily: fonts.semibold, fontSize: 12.5, color: palette.white },
  line: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 10.5, lineHeight: 15, color: 'rgba(255,255,255,0.85)', marginBottom: 4 },
});

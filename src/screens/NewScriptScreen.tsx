import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Pressable } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Icon from '../components/Icon';
import SegmentedControl from '../components/SegmentedControl';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import Screen from '../components/Screen';
import Field from '../components/Field';
import GradientButton from '../components/GradientButton';
import { NavBar, RIPPLE, TextButton } from '../components/Bits';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { ApiError, Projects, Usage } from '../api';
import { creditsLabel } from '../lib/format';
import { offerNotifications } from '../lib/notifications';
import { fonts, radii, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { RootStackParamList, UsageInfo } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'NewScript'>;

const DEMO_SCRIPT = `MAYA: I thought you weren't coming.
LEO: I almost didn't.
MAYA: Then why are you here?
LEO: Because I needed to say it before the lights go up.
MAYA: Say what?
LEO: That I remember every line except the one that matters.
MAYA: Then maybe stop rehearsing and just say it.`;

const ACCEPTED = ['.txt', '.text', '.pdf', '.docx'];
const pagesLabel = (pages: number | undefined) => (pages === undefined ? 'being measured' : `${pages} ${pages === 1 ? 'page' : 'pages'}`);

interface PickedFile { name: string; size: number; base64: string }
interface Preflight { requiredMilli: number; remainingMilli: number; allowed: boolean; pages?: number; reused?: boolean }

// The web's /scripts/new ("Add a Script"): price and size are measured as soon
// as a file is picked or text is pasted, and stated before the button.
export default function NewScriptScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [raw, setRaw] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [limits, setLimits] = useState<{ maxPages: number; wordsPerPage?: number } | null>(null);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Upload or paste, one at a time (design spec v5, screen 03). Both inputs are
  // kept, so switching back and forth never throws away a pasted script.
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');
  const measureSeq = useRef(0);
  const activeJob = useRef<number | null>(null);
  const jobSeq = useRef(0);

  useEffect(() => {
    Usage.me().then(setUsage).catch(() => {});
    Projects.uploadLimits().then(setLimits).catch(() => {});
    // Leaving mid-import (Back, or the swipe) cancels it, as Cancel did.
    return () => { activeJob.current = null; };
  }, []);

  const measure = async (body: Parameters<typeof Projects.preflight>[0]) => {
    const id = ++measureSeq.current;
    setPreflight(null);
    setSizeError(null);
    try {
      const r = await Projects.preflight(body);
      if (measureSeq.current === id) setPreflight(r);
    } catch (e) {
      const data = e instanceof ApiError ? (e.body as { error?: string; code?: string } | null) : null;
      if (measureSeq.current === id && data?.code === 'SCRIPT_TOO_LONG') setSizeError(data.error ?? 'This script is too large to import.');
    }
  };

  // Pasted text is measured after a pause in typing, as on the web (600 ms).
  useEffect(() => {
    if (mode !== 'paste') return;
    const text = raw.trim();
    if (!text) { measureSeq.current++; setPreflight(null); setSizeError(null); return; }
    const t = setTimeout(() => void measure({ rawScript: text }), 600);
    return () => clearTimeout(t);
  }, [raw, mode]);

  const switchMode = (m: 'upload' | 'paste') => {
    if (m === mode) return;
    setMode(m);
    measureSeq.current++;
    setPreflight(null);
    setSizeError(null);
    if (m === 'upload' && file) void measure({ filename: file.name, dataBase64: file.base64 });
  };
  // Only the visible input counts.
  const activeFile = mode === 'upload' ? file : null;
  const activeRaw = mode === 'paste' ? raw : '';

  const milliPerCredit = 1000;
  const maxPages = limits?.maxPages;
  const wordsPerPage = limits?.wordsPerPage;
  const pastedWords = activeRaw.trim() ? activeRaw.trim().split(/\s+/).length : 0;
  const pastedPages = pastedWords > 0 && wordsPerPage ? Math.ceil(pastedWords / wordsPerPage) : 0;
  const pastedTooLong = !activeFile && maxPages !== undefined && pastedPages > maxPages;
  const pastedTooLongMessage = `This script is about ${pastedPages} pages long. Scripts are limited to ${maxPages ?? 0} pages — please shorten it.`;
  const neededMilli = activeFile ? preflight?.requiredMilli ?? 0 : preflight?.requiredMilli ?? (pastedPages > 0 ? pastedPages * milliPerCredit : 0);
  const neededPages = preflight?.pages ?? (activeFile ? undefined : pastedPages || undefined);
  const remainingMilli = preflight?.remainingMilli ?? usage?.creditsRemainingMilli;
  const notEnough = remainingMilli !== undefined && neededMilli > 0 && neededMilli > remainingMilli;
  const alreadyOwned = !!preflight?.reused;
  const accountMilli = usage?.creditsRemainingMilli;
  const belowOneCredit = accountMilli !== undefined && accountMilli < milliPerCredit;
  const disabled = !usage || belowOneCredit;
  const canSubmit = !disabled && !notEnough && !sizeError && !pastedTooLong && !pending && !!title.trim() && (!!activeFile || !!activeRaw.trim());

  const pickFile = async () => {
    if (disabled) return;
    const res = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      copyToCacheDirectory: true,
    });
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    if (!ACCEPTED.some((ext) => a.name.toLowerCase().endsWith(ext))) {
      toast({ title: 'Upload a PDF, DOCX, or TXT file', variant: 'destructive' });
      return;
    }
    const base64 = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.Base64 });
    if (!title) setTitle(a.name.replace(/\.[^.]+$/, ''));
    setFile({ name: a.name, size: a.size || Math.round((base64.length * 3) / 4), base64 });
    void measure({ filename: a.name, dataBase64: base64 });
  };

  const submit = async () => {
    if (sizeError || pastedTooLong) {
      toast({ title: 'This script is too large to import', description: sizeError ?? pastedTooLongMessage, variant: 'destructive' });
      return;
    }
    if (notEnough) {
      toast({
        title: 'Not enough credits for this script',
        description: `This script is ${pagesLabel(neededPages)} and needs ${creditsLabel(neededMilli)}, but you have ${creditsLabel(remainingMilli ?? 0)} left. Import a shorter excerpt.`,
        variant: 'destructive',
      });
      return;
    }
    if (belowOneCredit) {
      toast({ title: 'You don’t have enough AI credits to add a new script. Wait for your allowance to reset.', variant: 'destructive' });
      return;
    }
    if (!title.trim()) { toast({ title: 'Add a title first', variant: 'destructive' }); return; }
    if (!activeFile && !activeRaw.trim()) { toast({ title: 'Upload a file or paste your script text', variant: 'destructive' }); return; }

    const job = ++jobSeq.current;
    activeJob.current = job;
    setPending(true);
    try {
      const project = activeFile
        ? await Projects.importFile(title.trim(), activeFile.name, activeFile.base64, activeFile.name.toLowerCase().endsWith('.pdf'))
        : await Projects.importText(title.trim(), activeRaw);
      // Cancelled while the request was in flight: undo it now that there is an id.
      if (activeJob.current !== job) { Projects.cancelParse(project.id).catch(() => {}); return; }
      if (project.reused) toast({ title: "You've already added this script — opening it.", description: 'No credits were used.' });
      else toast({ title: 'Script imported — parsing in the background.' });
      navigation.replace('ScriptDetail', { id: project.id });
      if (!project.reused) void offerNotifications();
    } catch (e) {
      if (activeJob.current !== job) return;
      toast({ title: (e instanceof Error && e.message) || "Couldn't import that script. Please try again.", variant: 'destructive' });
    } finally {
      if (activeJob.current === job) { activeJob.current = null; setPending(false); }
    }
  };

  const cancel = () => {
    if (!pending) { navigation.goBack(); return; }
    activeJob.current = null;
    toast({ title: 'Import cancelled.' });
    navigation.goBack();
  };

  const note = (text: string, tone: 'muted' | 'bad') => (
    <View style={[styles.note, { backgroundColor: tone === 'bad' ? theme.destructiveBg : theme.surface }]}>
      <Text style={{ ...fonts.regular, fontSize: 13, lineHeight: 19, color: tone === 'bad' ? theme.destructive : theme.muted }}>{text}</Text>
    </View>
  );
  const loadExample = () => { setMode('paste'); setRaw(DEMO_SCRIPT); if (!title) setTitle('Opening Night'); };

  return (
    <Screen keyboardAvoiding padded={false}>
      <NavBar title={material ? 'New Script' : undefined} onBack={cancel} />
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24, gap: 16, flexGrow: 1 }}>
        {/* iOS (design review v7, 03): the page names itself below the back button. */}
        {material ? null : <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">New script</Text>}
        {belowOneCredit ? (
          <View style={[styles.banner, { backgroundColor: theme.destructiveBg }]}>
            <Icon name="lock" size={20} color={theme.destructive} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.text }}>You need at least {creditsLabel(milliPerCredit)} to add a script</Text>
              <Text style={{ ...fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted, marginTop: 2 }}>
                You have {creditsLabel(accountMilli ?? 0)} left, and a script costs {creditsLabel(milliPerCredit)} per page. You can still rehearse the scripts already on your dashboard.
              </Text>
              <TextButton align="left" label="View plan & credits" onPress={() => navigation.navigate('Billing')} />
            </View>
          </View>
        ) : null}

        <Field label="Script title" value={title} onChangeText={setTitle} placeholder="Enter title" autoCapitalize="words" />

        <SegmentedControl
          options={[{ value: 'upload', label: 'Upload file' }, { value: 'paste', label: 'Paste script' }]}
          value={mode}
          onChange={switchMode}
        />

        {mode === 'upload' ? (
          file ? (
            <View style={[styles.fileCard, { backgroundColor: theme.surfaceAlt }, material && { borderRadius: mdShape.card }]}>
              <Icon name="doc" size={24} color={theme.accent} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ ...fonts.semibold, fontSize: 17, color: theme.text }}>{file.name}</Text>
                <Text style={{ ...fonts.regular, fontSize: 13, color: theme.muted, marginTop: 2 }}>{(file.size / 1024).toFixed(0)} KB</Text>
              </View>
              <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => { measureSeq.current++; setFile(null); setPreflight(null); setSizeError(null); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
                <Text style={{ ...fonts.medium, fontSize: 15, color: theme.accent }}>Remove</Text>
              </TouchableOpacity>
            </View>
          ) : (
            material ? (
              // Android: a surfaceContainer drop area opening the system
              // document picker (Storage Access Framework).
              <Pressable onPress={pickFile} disabled={disabled} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel="Choose a file" style={[styles.mdDrop, { backgroundColor: theme.surfaceAlt, opacity: disabled ? 0.6 : 1 }]}>
                <Icon name="doc" size={24} color={theme.accent} style={{ marginBottom: 12 }} />
                <Text style={{ ...fonts.medium, fontSize: 22, lineHeight: 28, color: theme.text }}>Choose a file</Text>
                <Text style={[md.body, { color: theme.muted, marginTop: 6 }]}>PDF, DOCX or TXT{maxPages ? ` · up to ${maxPages} pages` : ''}</Text>
              </Pressable>
            ) : (
            // iOS: the neutral drop card opening the system document picker.
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={pickFile} disabled={disabled} accessibilityRole="button" accessibilityLabel="Choose a file" style={[styles.drop, { backgroundColor: theme.surfaceAlt, opacity: disabled ? 0.6 : 1 }]}>
              <Icon name="doc" size={26} color={theme.accent} style={{ marginBottom: 14 }} />
              <Text style={[typo.section, { color: theme.text }]}>Choose a file</Text>
              <Text style={[typo.small, { color: theme.muted, marginTop: 6 }]}>PDF, DOCX or TXT{maxPages ? ` · up to ${maxPages} pages` : ''}</Text>
            </TouchableOpacity>
            )
          )
        ) : (
          <View style={{ gap: 8 }}>
            <TextInput
              editable={!disabled}
              value={raw}
              onChangeText={setRaw}
              multiline
              textAlignVertical="top"
              placeholder={"MAYA: I thought you weren't coming.\nLEO: I almost didn't.\nMAYA: Then why are you here?"}
              placeholderTextColor={theme.muted}
              accessibilityLabel="Script text"
              style={[styles.paste, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }, material ? styles.mdPaste : { borderWidth: 0, backgroundColor: theme.surfaceAlt }]}
            />
            <Text style={{ ...fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted }}>
              Write each line as NAME: line. Stage directions in (parentheses) are kept as acting notes.
            </Text>
          </View>
        )}

        {!activeFile && !activeRaw.trim() ? (
          material ? (
            <TouchableOpacity activeOpacity={PRESS_OPACITY} disabled={disabled} onPress={loadExample} accessibilityRole="button" style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ ...fonts.medium, fontSize: 15, color: theme.accent }}>Try an example script</Text>
            </TouchableOpacity>
          ) : <TextButton label="Try an example script" onPress={() => { if (!disabled) loadExample(); }} />
        ) : null}

        {/* Size first, then price — only one of these can be true. */}
        {alreadyOwned
          ? note("You've already added this script. Importing will just open it — no credits will be used.", 'muted')
          : sizeError || pastedTooLong
            ? note(sizeError ?? pastedTooLongMessage, 'bad')
            : notEnough
              ? note(`This script is ${pagesLabel(neededPages)} and needs ${creditsLabel(neededMilli)}, but you have ${creditsLabel(remainingMilli ?? 0)} left. Import a shorter excerpt.`, 'bad')
              : neededMilli > 0
                ? note(`This script is ${pagesLabel(neededPages)} and will use ${creditsLabel(neededMilli)}.${remainingMilli !== undefined ? ` You have ${creditsLabel(remainingMilli)} left.` : ''}`, 'muted')
                : null}

        {/* The action sits at the foot of the screen. */}
        <View style={{ flex: 1 }} />

        <GradientButton label={pending ? 'Importing…' : material ? 'Import Script' : 'Import script'} disabled={!canSubmit} onPress={submit} />

        {/* Apple 5.1.2(i): say where the script goes before it is sent. The
            providers are named only in the Privacy Policy, not in the app. */}
        {material ? (
          <View style={{ gap: 12 }}>
            <Text style={[md.body, { color: theme.muted }]}>Scripts are processed by Reherza and its AI service providers to read your lines and voice your scene partners.</Text>
            <Text style={[md.label, { fontSize: 15, color: theme.accent, alignSelf: 'flex-start' }]} onPress={() => navigation.navigate('Legal', { docId: 'privacy' })} accessibilityRole="link" suppressHighlighting>Privacy Policy</Text>
          </View>
        ) : (
        <View style={{ gap: 6 }}>
          <Text style={[typo.small, { color: theme.muted }]}>Scripts are processed by Reherza and its AI service providers to read your lines and voice your scene partners.</Text>
          <Text style={[typo.small, { color: theme.accent, alignSelf: 'flex-start' }]} onPress={() => navigation.navigate('Legal', { docId: 'privacy' })} accessibilityRole="link" suppressHighlighting>Privacy Policy</Text>
        </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', gap: 12, borderRadius: radii.cardSm, padding: 14 },
  fileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radii.cardSm, paddingLeft: 16, paddingRight: 8, paddingVertical: 12 },
  drop: { borderRadius: radii.card, paddingVertical: 40, paddingHorizontal: 20, alignItems: 'center' },
  paste: { borderWidth: 1, borderRadius: radii.button, padding: 14, minHeight: 220, ...fonts.regular, fontSize: 15, lineHeight: 22 },
  note: { borderRadius: radii.button, paddingHorizontal: 12, paddingVertical: 10 },
  mdDrop: { borderRadius: mdShape.card, paddingTop: 28, paddingBottom: 64, paddingHorizontal: 20, alignItems: 'center', overflow: 'hidden' },
  mdPaste: { borderRadius: mdShape.field, padding: 16, fontSize: 16, lineHeight: 24 },
});

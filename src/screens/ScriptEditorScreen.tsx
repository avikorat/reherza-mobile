import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Screen from '../components/Screen';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import PickerSheet from '../components/PickerSheet';
import { useToast } from '../components/Toast';
import { BackButton, Chip as MdChip, ChipRow, HeaderAction, IconButton, ListRow, MoreButton, NavBar, TextButton } from '../components/Bits';
import Field from '../components/Field';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import { useTheme } from '../ThemeContext';
import { ApiError, Projects } from '../api';
import { creditsLabel, formatScriptTitle, nameCase, spokenDialogueCount } from '../lib/format';
import { fonts, radii, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { ParsedLine, Project, RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'ScriptEditor'>;

const EMOTIONS = ['neutral', 'calm', 'confident', 'happy', 'joyful', 'excited', 'playful', 'sarcastic', 'angry', 'frustrated', 'anxious', 'nervous', 'startled', 'afraid', 'sad', 'emotional', 'tender', 'defeated'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const LOW_CONFIDENCE = 0.55;
const ACTIONS_HIDDEN_KEY = 'reherza_editor_actions_hidden';
const FORMAT_ERROR_CODES = new Set(['SCRIPT_FORMAT_UNRECOGNIZED', 'SCRIPT_NOT_EXTRACTABLE']);

type Role = 'ai' | 'user';
interface EditLine {
  clientId: string;
  speaker: string;
  dialogue: string;
  action: string;
  note: string;
  role?: Role;
  emotion: string;
  intensity?: number;
  deliveryNote: string;
  audioTags?: string[];
  confidence?: number;
  page?: number;
  showAction: boolean;
  showNote: boolean;
  showPerformance: boolean;
}

let seq = 0;
const genId = () => `l${Date.now().toString(36)}${(seq++).toString(36)}`;

function toEditLines(lines: ParsedLine[]): EditLine[] {
  return lines.map((l) => {
    const type = l.type ?? 'dialogue';
    const dialogue = type === 'dialogue' ? l.text ?? '' : '';
    const action = l.action || (type === 'action' ? l.text ?? '' : '');
    const note = l.note || (type === 'note' ? l.text ?? '' : '');
    const emotion = (l.emotion ?? '').trim();
    const deliveryNote = (l.deliveryNote ?? '').trim();
    return {
      clientId: genId(), speaker: l.speaker ?? '', dialogue, action, note, role: l.role, emotion,
      intensity: typeof l.intensity === 'number' ? l.intensity : undefined, deliveryNote, audioTags: l.audioTags,
      confidence: l.confidence, page: (l as { page?: number }).page,
      showAction: !!action.trim(), showNote: !!note.trim(), showPerformance: !!(emotion || deliveryNote || typeof l.intensity === 'number'),
    };
  });
}

const newLine = (speaker = ''): EditLine => ({
  clientId: genId(), speaker, dialogue: '', action: '', note: '', emotion: '', deliveryNote: '',
  showAction: false, showNote: false, showPerformance: false,
});

// The web's /scripts/:id/edit.
export default function ScriptEditorScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const projectId = route.params.id;
  const [project, setProject] = useState<Project | null>(null);
  const [lines, setLines] = useState<EditLine[]>([]);
  const [dirty, setDirty] = useState(false);
  const [filter, setFilter] = useState('');
  const [showActions, setShowActions] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [sheet, setSheet] = useState<{ title: string; items: Array<{ label: string; run: () => void }> } | null>(null);
  const [emotionFor, setEmotionFor] = useState<string | null>(null);
  const selections = useRef<Record<string, number>>({});
  const deletedSpoken = useRef<Set<string>>(new Set());
  const hydrated = useRef<Set<string>>(new Set());
  const prevStatus = useRef<string | undefined>(undefined);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  useEffect(() => {
    AsyncStorage.getItem(ACTIONS_HIDDEN_KEY).then((v) => setShowActions(v !== '1')).catch(() => {});
  }, []);
  const toggleActions = () => {
    const next = !showActions;
    setShowActions(next);
    (next ? AsyncStorage.removeItem(ACTIONS_HIDDEN_KEY) : AsyncStorage.setItem(ACTIONS_HIDDEN_KEY, '1')).catch(() => {});
  };

  const hydrate = (p: Project) => {
    const fresh = toEditLines(p.parsedLines || []);
    setLines(fresh);
    deletedSpoken.current = new Set();
    hydrated.current = new Set(fresh.map((l) => l.clientId));
  };

  const load = useCallback(async () => {
    try {
      const p = await Projects.get(projectId);
      setProject(p);
      if (!dirtyRef.current) hydrate(p);
    } catch {
      toast({ title: "That script doesn't exist", description: 'Taking you back to your dashboard.' });
      navigation.goBack();
    }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  // While a reprocess runs, poll and report how it landed, as the web does.
  const status = project?.parseStatus;
  useEffect(() => {
    if (prevStatus.current === 'processing' && status && status !== 'processing' && project) {
      const spoken = spokenDialogueCount(project.parsedLines);
      if (status === 'ready' && spoken > 0) {
        toast({ title: 'Script processed successfully', description: 'Your script has been processed again. Please review the lines before continuing.' });
      } else if (status === 'ready' || FORMAT_ERROR_CODES.has(project.parseErrorCode ?? '')) {
        toast({ title: 'Script format needs attention', description: "We couldn't identify valid dialogue from this script. Please check the formatting and try again, or add the lines manually.", variant: 'destructive' });
      } else {
        toast({ title: "We couldn't process this script", description: project.parseError ?? 'Please review the script format or edit the lines manually before continuing.', variant: 'destructive' });
      }
    }
    prevStatus.current = status;
    if (status !== 'processing') return;
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [status]);

  const mutate = (fn: (d: EditLine[]) => EditLine[]) => { setLines((p) => fn([...p])); setDirty(true); };
  const update = (id: string, patch: Partial<EditLine>) => mutate((d) => d.map((l) => (l.clientId === id ? { ...l, ...patch } : l)));
  const move = (i: number, dir: -1 | 1) => mutate((d) => {
    const t = i + dir;
    if (t < 0 || t >= d.length) return d;
    const [it] = d.splice(i, 1);
    d.splice(t, 0, it);
    return d;
  });
  const remove = (i: number) => mutate((d) => {
    if (d[i]?.dialogue.trim()) deletedSpoken.current.add(d[i].clientId);
    return d.filter((_, k) => k !== i);
  });
  const addAfter = (i: number) => mutate((d) => { d.splice(i + 1, 0, newLine(d[i]?.speaker ?? '')); return d; });
  const mergeDown = (i: number) => mutate((d) => {
    if (i >= d.length - 1) return d;
    const a = d[i], b = d[i + 1];
    const join = (x: string, y: string) => [x.trim(), y.trim()].filter(Boolean).join(' ');
    const action = join(a.action, b.action);
    const note = join(a.note, b.note);
    d.splice(i, 2, {
      ...a, dialogue: join(a.dialogue, b.dialogue), action, note,
      audioTags: Array.from(new Set([...(a.audioTags ?? []), ...(b.audioTags ?? [])])).slice(0, 3),
      showAction: a.showAction || b.showAction || !!action, showNote: a.showNote || b.showNote || !!note,
    });
    return d;
  });
  // Split at the cursor; with no usable cursor, at the space nearest the middle.
  const split = (id: string) => {
    const line = lines.find((l) => l.clientId === id);
    const text = line?.dialogue ?? '';
    let pos = selections.current[id] ?? -1;
    if (pos <= 0 || pos >= text.length) {
      const mid = Math.floor(text.length / 2);
      let best = -1;
      for (let k = 0; k < text.length; k++) if (text[k] === ' ' && (best === -1 || Math.abs(k - mid) < Math.abs(best - mid))) best = k;
      pos = best > 0 ? best : mid;
    }
    const first = text.slice(0, pos).trim();
    const second = text.slice(pos).trim();
    if (!second) { toast({ title: 'Place your cursor where you want to split' }); return; }
    mutate((d) => {
      const k = d.findIndex((l) => l.clientId === id);
      if (k === -1) return d;
      d.splice(k, 1, { ...d[k], dialogue: first }, { ...newLine(d[k].speaker), dialogue: second, role: d[k].role });
      return d;
    });
  };

  const speakers = useMemo(() => Array.from(new Set(lines.map((l) => l.speaker.trim()).filter(Boolean))), [lines]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) { const s = l.speaker.trim(); if (s) m.set(s, (m.get(s) ?? 0) + 1); }
    return m;
  }, [lines]);
  useEffect(() => { if (filter && !speakers.includes(filter)) setFilter(''); }, [speakers, filter]);
  const visible = lines.map((line, index) => ({ line, index }))
    .filter(({ line }) => !filter || line.speaker.trim() === filter)
    .filter(({ line }) => showActions || !!line.dialogue.trim() || !line.action.trim());
  const hiddenActions = lines.filter((l) => !l.dialogue.trim() && !!l.action.trim() && (!filter || l.speaker.trim() === filter)).length;
  const showActionsToggle = lines.some((l) => !!l.action.trim()) || !showActions;
  const isFiltered = !!filter || (!showActions && hiddenActions > 0);
  const dialogueCount = lines.filter((l) => l.speaker.trim() && l.dialogue.trim()).length;

  // Everything the AI voice is generated from: who says it, the words, and the
  // performance (emotion, intensity, action + delivery note, audio tags). A
  // change to ANY of these invalidates the voiced audio, so it has to go
  // through the cost quote. Comparing only the words let a performance-only
  // edit (intensity 80% → 75%) save for free and then fail at rehearsal.
  const voiceChanged = () => {
    const key = (rows: { speaker: string; text: string; emotion?: string; intensity?: number; action?: string; deliveryNote?: string; audioTags?: string[] }[]) =>
      rows.map((r) => [
        r.speaker.trim().toUpperCase(),
        r.text.trim().toLowerCase(),
        (r.emotion ?? '').trim().toLowerCase(),
        typeof r.intensity === 'number' ? r.intensity : '',
        [r.action, r.deliveryNote].map((v) => v?.trim()).filter(Boolean).join('; '),
        (r.audioTags ?? []).join(','),
      ].join('\u0000')).join('\u0001');
    const before = (project?.parsedLines ?? []).filter((l) => (l.type ?? 'dialogue') === 'dialogue' && l.speaker?.trim() && l.text?.trim());
    const after = lines.filter((l) => l.speaker.trim() && l.dialogue.trim()).map((l) => ({ ...l, text: l.dialogue }));
    return key(before) !== key(after);
  };

  const performSave = async () => {
    const cleaned = lines.filter((l) => l.dialogue.trim() || l.action.trim() || l.note.trim() || l.speaker.trim());
    if (!cleaned.some((l) => l.speaker.trim() && l.dialogue.trim())) {
      toast({ title: 'Add at least one spoken line before saving', variant: 'destructive' });
      return;
    }
    const payload: ParsedLine[] = cleaned.map((l, i) => {
      const line: ParsedLine & { page?: number } = { speaker: l.speaker.trim(), text: l.dialogue.trim(), lineIndex: i, type: 'dialogue' };
      if (l.role) line.role = l.role;
      if (l.action.trim()) line.action = l.action.trim();
      if (l.note.trim()) line.note = l.note.trim();
      if (l.emotion.trim()) line.emotion = l.emotion.trim().toLowerCase();
      if (typeof l.intensity === 'number') line.intensity = l.intensity;
      if (l.deliveryNote.trim()) line.deliveryNote = l.deliveryNote.trim();
      if (l.audioTags?.length) line.audioTags = l.audioTags;
      if (typeof l.confidence === 'number') line.confidence = l.confidence;
      if (typeof l.page === 'number') line.page = l.page;
      return line;
    });
    setSaving(true);
    try {
      await Projects.update(projectId, { parsedLines: payload });
      setDirty(false);
      deletedSpoken.current = new Set();
      toast({ title: 'Lines saved' });
      navigation.goBack();
    } catch (e) {
      toast({
        title: e instanceof ApiError && e.status === 402 ? 'Not enough credits to save this change' : "Couldn't save. Try again.",
        description: e instanceof ApiError && e.status === 402 ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const continueSave = () => {
    const deleted = deletedSpoken.current.size;
    if (!deleted) { void performSave(); return; }
    const alsoAdded = lines.some((l) => l.dialogue.trim() && !hydrated.current.has(l.clientId));
    Alert.alert(
      'Save changes?',
      alsoAdded
        ? 'You added and deleted dialogue lines. Do you want to save these changes?'
        : deleted === 1
          ? 'You deleted a dialogue line. This change will be saved permanently.'
          : `You deleted ${deleted} dialogue lines. These changes will be saved permanently.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm & Save', onPress: () => void performSave() }]
    );
  };

  const save = async () => {
    if (saving) return;
    if (!voiceChanged()) { continueSave(); return; }
    setSaving(true);
    const quoted = await Projects.editPrice(projectId).catch(() => null);
    setSaving(false);
    if (!quoted) { toast({ title: "Couldn't check what this save costs", description: 'Please try again.', variant: 'destructive' }); return; }
    if (quoted.milli <= 0) { continueSave(); return; }
    Alert.alert(
      `Save changes for ${creditsLabel(quoted.milli)}?`,
      `Your scene partner's lines have already been voiced for this script, so changing the lines or how they're performed uses ${creditsLabel(quoted.milli)} to generate new audio. Cancel keeps the script, and your credits, as they are.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: `Use ${creditsLabel(quoted.milli)} & save`, onPress: continueSave }]
    );
  };

  const reprocess = () => {
    const run = async () => {
      setReprocessing(true);
      try {
        const updated = await Projects.reprocess(projectId);
        setProject(updated);
        setDirty(false);
        hydrate(updated);
        toast({ title: 'Processing your script', description: "This can take a minute. The lines will update when it's done." });
      } catch {
        toast({ title: "We couldn't process this script", description: 'Please review the script format or edit the lines manually before continuing.', variant: 'destructive' });
      } finally {
        setReprocessing(false);
      }
    };
    if (!dirty) { void run(); return; }
    Alert.alert('Re-parse this script?', 'Any unsaved edits in this editor will be replaced.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Re-parse', style: 'destructive', onPress: () => void run() }]);
  };

  if (!project) {
    return <Screen><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={theme.accent} /></View></Screen>;
  }

  if (project.origin === 'library') {
    return (
      <Screen>
        <BackButton onPress={() => navigation.goBack()} />
        <View style={[styles.card, material ? { borderColor: theme.border, backgroundColor: theme.surface } : { borderWidth: 0, backgroundColor: theme.surfaceAlt }, { alignItems: 'center', marginTop: 24, padding: 24 }]}>
          <Text style={{ ...fonts.bold, fontSize: 16, color: theme.text }}>This scene can't be edited</Text>
          <Text style={{ ...fonts.regular, fontSize: 13.5, lineHeight: 20, color: theme.muted, textAlign: 'center', marginTop: 8 }}>
            Reherza Library scenes are shared, so they stay as written — and they stay free to rehearse. To work on your own version, add the script to your own scripts.
          </Text>
          <GradientButton small label="Back to the scene" onPress={() => navigation.goBack()} style={{ marginTop: 16 }} />
        </View>
      </Screen>
    );
  }

  const link = (label: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} disabled={disabled} accessibilityRole="button" style={{ minHeight: 32, justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ ...fonts.semibold, fontSize: 12.5, color: theme.accent }}>{label}</Text>
    </TouchableOpacity>
  );
  // An empty state: Android outlined, iOS on the neutral surface.
  const emptyCard = [styles.card, material ? { borderColor: theme.border, backgroundColor: theme.surface } : { borderWidth: 0, backgroundColor: theme.surfaceAlt }, { alignItems: 'center' as const, padding: 24 }];
  const legend = () =>
    Alert.alert('Editing lines', "Every line can hold three things, edited independently:\n\nDialogue: the spoken line, performed during rehearsal.\n\nAction: a stage direction. Not spoken, but used as context for your scene partner's delivery.\n\nNote: a personal reminder. Not spoken.");

  // Android: a line's actions on a sheet (Android's alert holds only two).
  const lineMenu = (i: number) => {
    const l = lines[i];
    if (!l) return;
    const isLast = i === lines.length - 1;
    setSheet({
      title: `Line ${i + 1}`,
      items: [
        ...(i > 0 && !isFiltered ? [{ label: 'Move up', run: () => move(i, -1) }] : []),
        ...(!isLast && !isFiltered ? [{ label: 'Move down', run: () => move(i, 1) }] : []),
        { label: 'Split at cursor', run: () => split(l.clientId) },
        ...(!isLast && !isFiltered ? [{ label: 'Merge with next line', run: () => mergeDown(i) }] : []),
        { label: 'Add line below', run: () => addAfter(i) },
        { label: 'Delete line', run: () => remove(i) },
      ],
    });
  };
  const moreMenu = (i: number) => {
    const l = lines[i];
    if (!l) return;
    setSheet({
      title: `Line ${i + 1}`,
      items: [
        ...(!l.showNote ? [{ label: 'Add a note', run: () => update(l.clientId, { showNote: true }) }] : []),
        ...(!l.showPerformance ? [{ label: 'Add performance', run: () => update(l.clientId, { showPerformance: true }) }] : []),
        ...(!l.showAction && showActions ? [{ label: 'Add an action', run: () => update(l.clientId, { showAction: true }) }] : []),
        { label: 'More options…', run: () => setTimeout(() => lineMenu(i), 350) },
      ],
    });
  };

  return (
    <Screen padded={false} keyboardAvoiding>
      <NavBar title={material ? 'Edit lines' : undefined} onBack={() => navigation.goBack()} right={<HeaderAction label={reprocessing ? 'Reprocessing…' : 'Reprocess'} onPress={reprocess} disabled={reprocessing} />} />

      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: material ? 180 : 150, gap: 16 }}>
        {/* Title, count, character chips (Android: Material review, 14; iOS:
            design review v7, 14, which names the page first). */}
        <View style={{ gap: material ? 12 : 4 }}>
          {material ? null : <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">Edit lines</Text>}
          <Text style={[material ? md.headline : typo.section, { color: theme.text, marginTop: material ? 0 : 8 }]} accessibilityRole={material ? 'header' : undefined}>{formatScriptTitle(project.title)}</Text>
          {material ? (
            <Text style={[md.body, { color: theme.muted, marginTop: 12 }]}>{dialogueCount} spoken line{dialogueCount === 1 ? '' : 's'}</Text>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[typo.body, { flex: 1, color: theme.muted }]}>{dialogueCount} spoken line{dialogueCount === 1 ? '' : 's'}</Text>
              <IconButton icon="info" label="About editing lines" color={theme.muted} onPress={legend} />
            </View>
          )}
          {speakers.length > 1 || showActionsToggle ? (
            <ChipRow style={!material && { marginTop: 4 }}>
              {speakers.length > 1 ? <MdChip label={`All ${lines.length}`} selected={!filter} onPress={() => setFilter('')} /> : null}
              {speakers.length > 1 ? speakers.map((s) => <MdChip key={s} label={`${nameCase(s)} ${counts.get(s) ?? 0}`} selected={filter === s} onPress={() => setFilter(s)} />) : null}
              {showActionsToggle ? <MdChip check label="Actions" selected={showActions} onPress={toggleActions} accessibilityLabel={`Show actions, ${showActions ? 'on' : 'off'}`} /> : null}
            </ChipRow>
          ) : null}
          {!showActions && hiddenActions > 0 ? (
            <Text style={[typo.small, { color: theme.muted, marginTop: material ? 0 : 8 }]}>
              {hiddenActions} action-only {hiddenActions === 1 ? 'line is' : 'lines are'} hidden. Line numbers keep their original positions, and nothing has been removed from the script.
            </Text>
          ) : null}
        </View>

        {visible.map(({ line, index: i }) => {
          const low = typeof line.confidence === 'number' && line.confidence < LOW_CONFIDENCE;
          const isLast = i === lines.length - 1;
          const extras = [!line.showNote ? 'Note' : null, !line.showPerformance ? 'Performance' : null, 'More options'].filter(Boolean).join(' · ');
          // iOS: white fields on the line's neutral card.
          const fieldBg = material ? undefined : theme.surfaceAlt;
          const fields = (
            <>
              {low ? <Text style={[typo.body, { color: theme.warning }]}>Low parser confidence. Please double-check this line.</Text> : null}
              <Field label="Character" labelBg={fieldBg} value={line.speaker} onChangeText={(v) => update(line.clientId, { speaker: v })} placeholder="Character name" autoCapitalize="characters" />
              <View style={{ gap: material ? 8 : 6 }}>
                <Text style={material ? [md.rowTitle, { color: theme.text }] : [styles.iosLabel, { color: theme.text }]}>Speaker</Text>
                <ChipRow>
                  {([['auto', 'Auto'], ['user', 'Me'], ['ai', 'AI']] as const).map(([k, label]) => (
                    <MdChip key={k} label={label} selected={k === 'auto' ? !line.role : line.role === k} onPress={() => update(line.clientId, { role: k === 'auto' ? undefined : k })} />
                  ))}
                </ChipRow>
              </View>
              <Field label="Dialogue" labelBg={fieldBg} value={line.dialogue} onChangeText={(v) => update(line.clientId, { dialogue: v })} onSelectionChange={(e) => { selections.current[line.clientId] = e.nativeEvent.selection.start; }} placeholder="Spoken line…" autoCapitalize="sentences" multiline />
              {line.showAction && showActions ? (
                <View>
                  <Field label="Action" labelBg={fieldBg} value={line.action} onChangeText={(v) => update(line.clientId, { action: v })} placeholder="Stage direction…" autoCapitalize="sentences" multiline />
                  <Text style={[typo.small, { color: theme.muted, marginTop: 4, paddingHorizontal: material ? 16 : 0 }]}>Not spoken. Used as context to shape the AI's emotional delivery.</Text>
                </View>
              ) : null}
              {line.showNote ? (
                <View>
                  <Field label="Note" labelBg={fieldBg} value={line.note} onChangeText={(v) => update(line.clientId, { note: v })} placeholder="Note to self…" autoCapitalize="sentences" multiline />
                  <Text style={[typo.small, { color: theme.muted, marginTop: 4, paddingHorizontal: material ? 16 : 0 }]}>A reminder for you. Not spoken.</Text>
                </View>
              ) : null}
              {line.showPerformance ? (
                <View style={{ gap: 12 }}>
                  <Text style={material ? [md.rowTitle, { color: theme.text }] : [styles.iosLabel, { color: theme.text }]}>Performance</Text>
                  <ListRow title={line.emotion ? (EMOTIONS.includes(line.emotion) ? cap(line.emotion) : `Legacy: ${line.emotion}`) : 'Select emotion'} subtitle="Emotion" trailing="chevron" onPress={() => setEmotionFor(line.clientId)} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={[typo.body, { color: theme.muted, marginRight: 4 }]}>Intensity</Text>
                    <IconButton icon="minus" label="Less intense" onPress={() => update(line.clientId, { intensity: Math.max(0, Math.round(((line.intensity ?? 0.5) - 0.05) * 100) / 100) })} />
                    <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: material ? theme.surfaceAlt : theme.divider, overflow: 'hidden' }}>
                      <View style={{ width: `${(line.intensity ?? 0.5) * 100}%`, height: '100%', backgroundColor: theme.accent }} />
                    </View>
                    <IconButton icon="plus" label="More intense" onPress={() => update(line.clientId, { intensity: Math.min(1, Math.round(((line.intensity ?? 0.5) + 0.05) * 100) / 100) })} />
                    <Text style={[typo.label, { color: theme.muted, width: 40, textAlign: 'right', fontVariant: material ? undefined : ['tabular-nums'] }]}>{Math.round((line.intensity ?? 0.5) * 100)}%</Text>
                  </View>
                  <Field label="Delivery note" labelBg={fieldBg} value={line.deliveryNote} onChangeText={(v) => update(line.clientId, { deliveryNote: v })} placeholder="How to read it (subtext, beat)…" autoCapitalize="sentences" multiline />
                </View>
              ) : null}
            </>
          );
          // Android: a "Line N" header strip with the line's menu, outlined
          // fields on the page, and Note · Performance · More options on one row.
          if (material) {
            return (
              <View key={line.clientId} style={{ gap: 12 }}>
                <View style={[styles.mdLineHead, { backgroundColor: theme.surfaceAlt }]}>
                  <Text style={[md.section, { flex: 1, color: theme.text }]}>Line {i + 1}</Text>
                  <IconButton icon="more" label={`Actions for line ${i + 1}`} onPress={() => lineMenu(i)} />
                </View>
                {fields}
                <ListRow title={extras} trailing="chevron" onPress={() => moreMenu(i)} />
              </View>
            );
          }
          // iOS: each line on a neutral card, reorder and its menu in the
          // header, then Note · Performance · More options as a link below.
          const step = (icon: 'arrowUp' | 'arrowDown', label: string, dir: -1 | 1, off: boolean) => (
            <View style={{ opacity: off ? 0.3 : 1 }} pointerEvents={off ? 'none' : 'auto'}>
              <IconButton icon={icon} label={label} size={18} color={theme.text} onPress={() => move(i, dir)} />
            </View>
          );
          return (
            <View key={line.clientId} style={{ gap: 4 }}>
              <View style={[styles.iosLine, { backgroundColor: theme.surfaceAlt }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: -8, marginTop: -8, marginBottom: -4 }}>
                  <Text style={[typo.titleMedium, { flex: 1, color: theme.text }]} accessibilityRole="header">Line {i + 1}</Text>
                  {step('arrowUp', 'Move up', -1, i === 0 || isFiltered)}
                  {step('arrowDown', 'Move down', 1, isLast || isFiltered)}
                  <MoreButton label={`Actions for line ${i + 1}`} color={theme.text} onPress={() => lineMenu(i)} />
                </View>
                {fields}
              </View>
              <TextButton align="left" label={`${extras} ›`} onPress={() => moreMenu(i)} />
            </View>
          );
        })}

        {lines.length === 0 ? (
          <View style={emptyCard}>
            <Text style={{ ...fonts.semibold, fontSize: 14, color: theme.text }}>No lines yet</Text>
            <Text style={{ ...fonts.regular, fontSize: 12.5, color: theme.muted, marginTop: 4 }}>Add your first line to get started.</Text>
          </View>
        ) : visible.length === 0 && !filter && !showActions ? (
          <View style={emptyCard}>
            <Text style={{ ...fonts.semibold, fontSize: 14, color: theme.text }}>Every line here is an action</Text>
            <Text style={{ ...fonts.regular, fontSize: 12.5, color: theme.muted, marginTop: 4, textAlign: 'center' }}>Nothing has been removed — turn actions back on to see them.</Text>
            {link('Show actions', toggleActions)}
          </View>
        ) : visible.length === 0 && filter ? (
          <View style={emptyCard}>
            <Text style={{ ...fonts.semibold, fontSize: 14, color: theme.text }}>No lines for {filter}</Text>
            {link('Show all lines', () => setFilter(''))}
          </View>
        ) : null}

        <OutlineButton icon="plus" label={`Add a line${filter ? ` for ${nameCase(filter)}` : ''}`} onPress={() => mutate((d) => { d.push(newLine(filter)); return d; })} />
      </ScrollView>

      {material ? (
        // Android: the save state above full-size Cancel / Save lines.
        <View style={[styles.mdSaveBar, { backgroundColor: theme.bg, paddingBottom: insets.bottom + 12 }]}>
          <Text numberOfLines={1} style={[md.body, { color: theme.muted }]}>{dirty ? 'Unsaved changes' : 'All changes saved'}</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <OutlineButton flex label="Cancel" onPress={() => navigation.goBack()} style={{ flex: 0.8 }} />
            <GradientButton label={saving ? 'Saving…' : 'Save lines'} disabled={saving || !dirty} onPress={() => void save()} style={{ flex: 1.2 }} />
          </View>
        </View>
      ) : (
      // iOS: the save state over a Cancel link, Save lines beside them.
      <View style={[styles.iosSaveBar, { backgroundColor: theme.bg, borderTopColor: theme.divider, paddingBottom: insets.bottom + 8 }]}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={[typo.small, { color: theme.muted }]}>{dirty ? 'Unsaved changes' : 'All changes saved'}</Text>
          <TextButton align="left" label="Cancel" onPress={() => navigation.goBack()} />
        </View>
        <GradientButton label={saving ? 'Saving…' : 'Save lines'} disabled={saving || !dirty} onPress={() => void save()} style={{ minWidth: 150 }} />
      </View>
      )}

      <PickerSheet
        open={!!sheet}
        title={sheet?.title ?? ''}
        options={(sheet?.items ?? []).map((it, n) => ({ value: String(n), label: it.label }))}
        onPick={(n) => sheet?.items[Number(n)]?.run()}
        onClose={() => setSheet(null)}
      />

      <PickerSheet
        open={!!emotionFor}
        title="Emotion"
        value={lines.find((l) => l.clientId === emotionFor)?.emotion || null}
        options={EMOTIONS.map((e) => ({ value: e, label: cap(e) }))}
        onPick={(e) => { if (emotionFor) update(emotionFor, { emotion: e }); }}
        onClose={() => setEmotionFor(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radii.card, padding: 14 },
  mdLineHead: { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderRadius: 12, paddingLeft: 16, paddingRight: 4 },
  mdSaveBar: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 12, paddingHorizontal: 20, paddingTop: 12 },
  iosSaveBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  iosLine: { borderRadius: radii.card, padding: 14, gap: 14 },
  iosLabel: { ...fonts.semibold, fontSize: 13, lineHeight: 18 },
});

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import Icon from '../components/Icon';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import PickerSheet from '../components/PickerSheet';
import ParseProgress from '../components/ParseProgress';
import SelfTapeSheet, { type BlockedStart } from '../components/SelfTapeSheet';
import { useToast } from '../components/Toast';
import { MoreButton, NavBar } from '../components/Bits';
import { useTheme } from '../ThemeContext';
import { ApiError, Projects, Tts, Usage, Voices } from '../api';
import { playBase64 } from '../lib/audio';
import { creditsLabel, formatScriptTitle, isAllowanceFailure, isSpokenDialogue, nameCase } from '../lib/format';
import { showMenu } from '../lib/menu';
import { fonts, radii, palette, PRESS_OPACITY, controlChip } from '../theme';
import type { ParsedLine, Project, RootStackParamList, UsageInfo, Voice, VoiceAssignment } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'ScriptDetail'>;

const PREVIEW_LINE = "Hello, I'm your scene partner. Ready whenever you are.";
const errMsg = (e: unknown) => (e instanceof Error ? e.message : undefined);

// The web's /scripts/:id. Rehearsals and self-tapes are NOT listed here any
// more — they live under History, as on the web.
export default function ScriptDetailScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const toast = useToast();
  const projectId = route.params.id;
  const [project, setProject] = useState<Project | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [assignments, setAssignments] = useState<VoiceAssignment[]>([]);
  const [rolesOverride, setRolesOverride] = useState<string[] | null>(null);
  const [savingRoles, setSavingRoles] = useState(false);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [selfTapeOpen, setSelfTapeOpen] = useState(false);
  const [showScript, setShowScript] = useState(false);
  const prevStatus = useRef<string | undefined>(undefined);

  const loadVoices = useCallback(() => {
    Voices.forProject(projectId).then(setAssignments).catch(() => {});
  }, [projectId]);

  const loadProject = useCallback(async () => {
    try {
      setProject(await Projects.get(projectId));
    } catch {
      toast({ title: "That script doesn't exist", description: 'Taking you back to your dashboard.' });
      navigation.goBack();
    }
  }, [projectId]);

  useFocusEffect(
    useCallback(() => {
      void loadProject();
      loadVoices();
      Voices.available().then(setVoices).catch(() => {});
      Usage.me().then(setUsage).catch(() => {});
    }, [loadProject, loadVoices])
  );

  // Poll while parsing (3 s, as the web); refresh voices once it lands.
  const status = project?.parseStatus;
  useEffect(() => {
    if (status === 'ready' && prevStatus.current === 'processing') loadVoices();
    prevStatus.current = status;
    if (status !== 'processing') return;
    const id = setInterval(() => { Projects.get(projectId).then(setProject).catch(() => {}); }, 3000);
    return () => clearInterval(id);
  }, [status]);

  if (!project) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={theme.accent} /></View>
      </Screen>
    );
  }

  const title = formatScriptTitle(project.title);
  const speakers = project.speakers || [];
  const lines = (project.parsedLines || []).filter(isSpokenDialogue);
  const projectRoles = project.selectedCharacters?.length ? project.selectedCharacters : project.selectedCharacter ? [project.selectedCharacter] : [];
  const roles = rolesOverride ?? projectRoles;
  const me = roles[0] ?? null;
  const others = speakers.filter((s) => !roles.includes(s));
  const assignmentOf = (s: string) => assignments.find((a) => a.speaker === s);
  const allVoiced = !!me && others.length > 0 && others.every((s) => assignmentOf(s));
  const processing = project.parseStatus === 'processing';
  const failed = project.parseStatus === 'failed';
  const isLibrary = project.origin === 'library';
  const limitReached = failed && isAllowanceFailure(project.parseErrorCode);
  const overLimit = !!usage?.exceeded;
  const canReprocessNow = limitReached && !!usage && !usage.exceeded;
  const ready = !processing && !failed && !!me && (others.length === 0 || allVoiced);
  const allSelected = lines.length > 0 && selected.size === lines.length;

  const toggleRole = (s: string) => {
    if (savingRoles) return;
    const next = roles.includes(s) ? roles.filter((r) => r !== s) : [...roles, s];
    if (!next.length) return;
    setRolesOverride(next);
    setSavingRoles(true);
    Projects.update(projectId, { selectedCharacters: next })
      .then(setProject)
      .catch((e) => toast({ title: "Couldn't change your role", description: errMsg(e), variant: 'destructive' }))
      .finally(() => { setRolesOverride(null); setSavingRoles(false); });
  };

  const speak = async (voiceId: string, done: () => void) => {
    try {
      const res = await Tts.speak({ text: PREVIEW_LINE, voiceId });
      // The server's mock clip is a malformed, empty WAV: there is nothing to
      // play, so say so instead of feeding it to the player.
      if (res.mock) { toast({ title: 'Using mock audio, add ELEVENLABS_API_KEY for real voices' }); done(); return; }
      await playBase64(res.audioBase64, res.mimeType, done);
    } catch {
      done();
      toast({ title: 'Voice failed to generate. Try again.', variant: 'destructive' });
    }
  };

  const testVoice = () => {
    const voiceId = others.map((s) => assignmentOf(s)?.voiceId).find(Boolean) || voices[0]?.voiceId;
    if (!voiceId) { toast({ title: 'No voice available to test yet', variant: 'destructive' }); return; }
    setTesting(true);
    void speak(voiceId, () => setTesting(false));
  };

  const preview = (voiceId: string) => {
    setPreviewing(voiceId);
    void speak(voiceId, () => setPreviewing(null));
  };

  const changeVoice = async (speaker: string, voiceId: string) => {
    const voice = voices.find((v) => v.voiceId === voiceId);
    if (!voice) return;
    const current = assignmentOf(speaker);
    const q = await Voices.changePrice(projectId, speaker).catch(() => null);
    const price = !q
      ? 0
      : q.isFirstPick || q.currentVoiceId === voiceId || (current && current.voiceId === voiceId) ? 0 : q.milli;
    const apply = () =>
      Voices.assign(projectId, speaker, voiceId, voice.name)
        .then(loadVoices)
        .catch((e) => toast({ title: e instanceof ApiError && e.status === 402 ? 'Not enough credits' : "Couldn't change that voice", description: errMsg(e), variant: 'destructive' }));
    if (price <= 0) { void apply(); return; }
    Alert.alert(
      `Change ${speaker}’s voice?`,
      `${speaker}'s lines have already been voiced. The new voice uses ${creditsLabel(price)} when those lines are generated again: at your next rehearsal or self-tape. Nothing is charged now, and nothing at all if that voice's audio already exists.` +
        (usage?.creditsRemainingMilli != null ? ` You have ${creditsLabel(usage.creditsRemainingMilli)} left.` : ''),
      [{ text: 'Keep current voice', style: 'cancel' }, { text: 'Change voice', onPress: () => void apply() }]
    );
  };

  const retry = async () => {
    setRetrying(true);
    try {
      await Projects.reprocess(projectId);
      toast({ title: "Reprocessing… we'll parse it again in the background." });
      void loadProject();
    } catch (e) {
      toast({ title: errMsg(e) ?? "Couldn't start reprocessing. Please try again.", variant: 'destructive' });
    } finally {
      setRetrying(false);
      Usage.me().then(setUsage).catch(() => {});
    }
  };

  // One delete path for one line or a selection; priced first (edit-price),
  // then confirmed with the count and the price in the sentence.
  const confirmDelete = async (indexes: number[]) => {
    if (deleting) return;
    if (lines.length <= 1) { toast({ title: 'Keep at least one line', description: 'A script needs one spoken line.', variant: 'destructive' }); return; }
    const quoted = await Projects.editPrice(projectId).catch(() => null);
    if (!quoted) { toast({ title: "Couldn't check what this change costs", description: 'Please try again.', variant: 'destructive' }); return; }
    const price = quoted.milli > 0 ? quoted.milli : 0;
    const priceNote = price ? ` Because this script's voices already exist, the change uses ${creditsLabel(price)}.` : '';
    const single = indexes.length === 1 ? lines.find((l) => l.lineIndex === indexes[0]) : null;
    const n = indexes.length;
    Alert.alert(
      single ? 'Delete this line?' : 'Delete selected lines?',
      (single
        ? `${single.speaker}: “${single.text}” will be removed. This action cannot be undone.`
        : `You're about to delete ${n} dialogue ${n === 1 ? 'line' : 'lines'}. This action cannot be undone.`) + priceNote,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: price ? `Use ${creditsLabel(price)} & delete` : single ? 'Delete Line' : `Delete ${n} ${n === 1 ? 'Line' : 'Lines'}`,
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              const updated = await Projects.bulkDeleteLines(projectId, indexes, (project.parsedLines || []).length);
              setProject(updated);
              setSelected(new Set());
              toast({ title: single ? 'Line deleted' : `${n} line${n === 1 ? '' : 's'} deleted` });
              if (price) Usage.me().then(setUsage).catch(() => {});
            } catch (e) {
              if (e instanceof ApiError && e.status === 409) setSelected(new Set());
              toast({
                title: e instanceof ApiError && e.status === 402 ? 'Not enough credits to delete this line' : errMsg(e) || "Couldn't delete that. Please try again.",
                variant: 'destructive',
              });
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  const showBlocked = (b: BlockedStart) =>
    Alert.alert(
      b.outOfCredits ? 'Not enough AI voice credits' : 'Your self-tape couldn’t start',
      `${b.message}\n\n${b.outOfCredits ? 'Your self-tape didn’t start, so nothing was recorded and no credits were used.' : 'Your self-tape didn’t start. Nothing was recorded.'}`,
      b.outOfCredits ? [{ text: 'Close' }] : [{ text: 'Close', style: 'cancel' }, { text: 'Try again', onPress: () => setSelfTapeOpen(true) }]
    );

  const chip = (label: string, tone: 'warning' | 'danger') => (
    <View style={[styles.statusChip, { backgroundColor: tone === 'danger' ? theme.destructiveBg : theme.warningBg }]}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone === 'danger' ? theme.destructive : theme.warning }} />
      <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: tone === 'danger' ? theme.destructive : theme.warning }}>{label}</Text>
    </View>
  );

  const roleInfo = () =>
    Alert.alert(
      'Your role(s)',
      'Tap a character to play it. You can play more than one.' + (isLibrary ? '' : '\n\nChanging roles is free. If the new cast needs a character voiced for the first time, starting may use a credit.')
    );

  const menu = () =>
    showMenu([
      ...(!isLibrary ? [{ label: 'Edit lines', onPress: () => navigation.navigate('ScriptEditor', { id: projectId }) }] : []),
      { label: 'View history', onPress: () => navigation.navigate('HistoryScript', { id: projectId }) },
    ]);

  // Design spec v5, screen 04: roles, scene partners with their voices, the
  // script behind one row, and the two ways to start at the bottom.
  return (
    <Screen padded={false}>
      <NavBar title="Rehearsal Setup" onBack={() => navigation.goBack()} right={<MoreButton onPress={menu} />} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 16 }}>
        <View>
          <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">{title}</Text>
          {processing || failed ? (
            <View style={{ marginTop: 8 }}>
              {chip(processing ? 'Parsing your script…' : limitReached ? 'Paused — out of credits' : 'Parsing failed', processing || limitReached ? 'warning' : 'danger')}
            </View>
          ) : (
            <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.muted, marginTop: 4 }}>
              {speakers.length} character{speakers.length === 1 ? '' : 's'} · {lines.length} lines
            </Text>
          )}
          {overLimit && !processing && !failed ? (
            <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.warning, marginTop: 10 }}>
              {isLibrary
                ? "You're out of credits. Reherza Library scenes are always free to rehearse, so you can start this one as normal — scoring your performance afterwards is what needs credits."
                : "You're out of credits. You can still rehearse this script with the lines it came with, but testing, previewing or generating new voices is paused until it resets — and any line you edit from now on will play as a silent read until then."}
            </Text>
          ) : null}
        </View>

        {processing ? (
          <View style={[styles.banner, { backgroundColor: theme.warningBg }]}>
            <ParseProgress startedAt={project.parseStartedAt} />
          </View>
        ) : null}

        {failed ? (
          <View style={[styles.banner, { backgroundColor: limitReached ? theme.warningBg : theme.destructiveBg }]}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Icon name={limitReached ? 'bolt' : 'warning'} size={22} color={limitReached ? theme.warning : theme.destructive} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: limitReached ? theme.warning : theme.destructive }}>
                  {limitReached ? "You're out of credits" : "We couldn't read this script"}
                </Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted, marginTop: 2 }}>
                  {project.parseError ||
                    (limitReached
                      ? 'Parsing stopped because you ran out of credits. Your script is saved.'
                      : "The file may be scanned, image-only, or in a format we don't recognise yet. Your upload is saved.")}
                </Text>
                {limitReached ? (
                  <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted, marginTop: 4 }}>
                    {canReprocessNow
                      ? 'Your script is saved and you have credits again — pick up where it stopped.'
                      : 'Your script is saved — parsing resumes when you retry after your limit resets.'}
                  </Text>
                ) : null}
                {project.rawScript && lines.length === 0 ? (
                  <View style={{ marginTop: 10 }}>
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: theme.text }}>Your script text — nothing was lost</Text>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 220, marginTop: 6, backgroundColor: theme.surface, borderRadius: 8 }} contentContainerStyle={{ padding: 10 }}>
                      <Text selectable style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.text }}>{project.rawScript}</Text>
                    </ScrollView>
                    <OutlineButton
                      small
                      label="Copy text"
                      style={{ alignSelf: 'flex-start', marginTop: 8 }}
                      onPress={() =>
                        Clipboard.setStringAsync(project.rawScript ?? '')
                          .then(() => toast({ title: 'Script text copied.' }))
                          .catch(() => toast({ title: "Couldn't copy automatically", description: 'Select the text above and copy it.', variant: 'destructive' }))
                      }
                    />
                  </View>
                ) : null}
              </View>
            </View>
            <View style={{ gap: 8, marginTop: 14 }}>
              {limitReached && !canReprocessNow ? null : (
                <GradientButton
                  small
                  disabled={retrying}
                  label={canReprocessNow ? (retrying ? 'Starting…' : 'Rerun script') : retrying ? 'Trying again…' : 'Try parsing again'}
                  onPress={retry}
                />
              )}
              <OutlineButton small label="Enter the lines myself" onPress={() => navigation.navigate('ScriptEditor', { id: projectId })} />
            </View>
          </View>
        ) : null}

        {processing ? (
          <Card padding={20} style={{ alignItems: 'center' }}>
            <Icon name="hourglass" size={24} color={theme.muted} style={{ marginBottom: 10 }} />
            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: theme.text, marginBottom: 4 }}>Setup unlocks when parsing finishes</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted, textAlign: 'center' }}>Choose your character and assign voices once your script is ready.</Text>
          </Card>
        ) : null}

        {!processing && !failed ? (
          <Card padding={16}>
            <View style={styles.cardHead}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>Your role(s)</Text>
              <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={roleInfo} accessibilityRole="button" accessibilityLabel="About choosing roles" style={styles.icon44}>
                <Icon name="info" size={20} color={theme.muted} />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {speakers.map((sp) => {
                const on = roles.includes(sp);
                return (
                  <TouchableOpacity activeOpacity={PRESS_OPACITY}
                    key={sp}
                    onPress={() => toggleRole(sp)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={nameCase(sp)}
                    style={[styles.roleChip, { backgroundColor: on ? theme.accent : theme.surfaceAlt }]}
                  >
                    {on ? <Icon name="check" size={15} color={palette.white} /> : null}
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: on ? palette.white : theme.text }}>{nameCase(sp)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>
        ) : null}

        {!processing && !failed && me && others.length > 0 ? (
          <Card padding={16}>
            <Text style={[styles.cardTitle, { color: theme.text, marginBottom: 4 }]}>Scene partners</Text>
            {others.map((sp, i) => {
              const a = assignmentOf(sp);
              const v = a ? voices.find((x) => x.voiceId === a.voiceId) : null;
              const detail = v ? [v.gender, v.accent].filter(Boolean).map((t) => nameCase(t!)).join(' · ') : '';
              return (
                <View key={sp} style={[styles.partner, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 17, color: theme.text }}>{nameCase(sp)}</Text>
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setPicking(sp)} accessibilityRole="button" accessibilityLabel={`Voice for ${nameCase(sp)}: ${a ? v?.name ?? a.voiceName : 'not chosen'}`} style={styles.voiceRow}>
                      <Text numberOfLines={1} style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }}>{a ? v?.name ?? a.voiceName : 'Choose a voice'}</Text>
                      <Icon name="down" size={14} color={theme.accent} />
                    </TouchableOpacity>
                    {detail ? <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted }}>{detail}</Text> : null}
                  </View>
                  {a ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => preview(a.voiceId)} disabled={!!previewing || overLimit} accessibilityRole="button" accessibilityLabel={`Preview ${v?.name ?? a.voiceName}`} style={[styles.icon44, { opacity: overLimit ? 0.5 : 1 }]}>
                      {previewing === a.voiceId ? <ActivityIndicator color={theme.accent} /> : <Icon name="play" size={28} color={theme.accent} />}
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={testVoice} disabled={testing || overLimit} accessibilityRole="button" accessibilityHint="Plays a short line so you can check you can hear your scene partner" style={[styles.testAudio, { borderTopColor: theme.divider, opacity: overLimit ? 0.5 : 1 }]}>
              <Icon name="speaker" size={18} color={theme.accent} />
              <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }}>{testing ? 'Playing…' : 'Test audio'}</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {lines.length ? (
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setShowScript((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showScript }}>
            <Card padding={16} style={styles.scriptRow}>
              <Icon name="doc" size={20} color={theme.accent} />
              <Text style={{ flex: 1, fontFamily: fonts.regular, fontSize: 17, color: theme.text }}>{isLibrary ? 'View script' : 'View & edit script'}</Text>
              <Icon name={showScript ? 'down' : 'forward'} size={16} color={theme.muted} />
            </Card>
          </TouchableOpacity>
        ) : null}

        {lines.length && showScript ? (
          <Card padding={0}>
            <View style={[styles.dialogueHead, { borderBottomColor: theme.divider }]}>
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted }}>{lines.length} lines total</Text>
              {!isLibrary ? (
                <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ScriptEditor', { id: projectId })} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
                  <Icon name="pencil" size={15} color={theme.accent} />
                  <Text style={{ fontFamily: fonts.medium, fontSize: 15, color: theme.accent }}>Edit lines</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {!isLibrary ? (
              <View style={[styles.selectBar, { borderBottomColor: theme.divider }]}>
                <TouchableOpacity activeOpacity={PRESS_OPACITY}
                  onPress={() => setSelected(allSelected ? new Set() : new Set(lines.map((l) => l.lineIndex)))}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: allSelected }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}
                >
                  <Box on={allSelected} />
                  <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: theme.muted }}>{allSelected ? 'Clear all' : 'Select all'}</Text>
                </TouchableOpacity>
                {selected.size > 0 ? (
                  <>
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: theme.text }}>{selected.size} selected</Text>
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void confirmDelete([...selected])} disabled={deleting} accessibilityRole="button" style={[styles.delBtn, { backgroundColor: theme.destructive }]}>
                      <Icon name="trash" size={14} color={palette.white} />
                      <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: palette.white }}>{deleting ? 'Deleting…' : `Delete Selected (${selected.size})`}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </View>
            ) : null}
            {lines.map((l: ParsedLine, i) => {
              const mine = roles.includes(l.speaker);
              const on = selected.has(l.lineIndex);
              return (
                <View key={l.lineIndex} style={[styles.line, { backgroundColor: on ? theme.accentBg : 'transparent' }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                  {!isLibrary ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} hitSlop={4}
                      onPress={() => setSelected((p) => { const n = new Set(p); if (n.has(l.lineIndex)) n.delete(l.lineIndex); else n.add(l.lineIndex); return n; })}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`Select line ${i + 1}`}
                      style={styles.boxHit}
                    >
                      <Box on={on} />
                    </TouchableOpacity>
                  ) : null}
                  <View style={{ flex: 1, paddingVertical: 2 }}>
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: mine ? theme.accent : theme.muted }}>
                      {nameCase(l.speaker)}{mine ? ' (you)' : ''}
                    </Text>
                    <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: theme.text }}>{l.text}</Text>
                  </View>
                  {!isLibrary ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} hitSlop={4} onPress={() => void confirmDelete([l.lineIndex])} disabled={deleting} accessibilityRole="button" accessibilityLabel="Delete line" style={styles.boxHit}>
                      <Icon name="trash" size={17} color={theme.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
          </Card>
        ) : null}

        {!processing && !failed && !me ? (
          <Text style={[styles.hint, { color: theme.muted }]}>Select your character above to continue</Text>
        ) : !processing && !failed && !ready && others.length > 0 ? (
          <Text style={[styles.hint, { color: theme.muted }]}>Assign a voice to each character to begin</Text>
        ) : null}

        {/* Rendered only when they work — never a disabled primary. */}
        {ready ? (
          <View style={{ gap: 12 }}>
            <GradientButton label="Start Rehearsal" onPress={() => navigation.navigate('RehearsalRoom', { id: projectId })} />
            <OutlineButton icon="video" label="Record Self-Tape" onPress={() => setSelfTapeOpen(true)} />
          </View>
        ) : null}
      </ScrollView>

      <PickerSheet
        open={!!picking}
        title={picking ? `Voice for ${nameCase(picking)}` : ''}
        value={picking ? assignmentOf(picking)?.voiceId ?? null : null}
        options={voices.map((v) => ({ value: v.voiceId, label: `${v.name} · ${[v.gender, v.accent].filter(Boolean).map((t) => nameCase(t!)).join(' · ')}` }))}
        onPick={(id) => { if (picking) void changeVoice(picking, id); }}
        onClose={() => setPicking(null)}
      />
      <SelfTapeSheet
        open={selfTapeOpen}
        projectId={projectId}
        onClose={() => setSelfTapeOpen(false)}
        onStart={(countdown) => navigation.navigate('Studio', { id: projectId, countdown })}
        onBlocked={showBlocked}
      />
    </Screen>
  );
}

function Box({ on }: { on: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: on ? theme.accent : theme.borderStrong, backgroundColor: on ? theme.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {on ? <Icon name="check" size={13} color={palette.white} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.5 },
  statusChip: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  banner: { borderRadius: radii.card, padding: 16 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: -8, marginBottom: 4 },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 17 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  roleChip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, minWidth: 88, paddingHorizontal: 16, borderRadius: radii.button },
  partner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  voiceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 32 },
  testAudio: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, marginTop: 4, borderTopWidth: StyleSheet.hairlineWidth },
  scriptRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hint: { fontFamily: fonts.regular, fontSize: 13, textAlign: 'center' },
  dialogueHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  selectBar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  delBtn: { ...controlChip, borderRadius: radii.button },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  boxHit: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});

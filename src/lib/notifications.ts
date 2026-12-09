import { Alert, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { Push } from '../api';
import { diag } from './diag';
import type { RootStackParamList } from '../types';

// Notifications, two kinds:
//   local  the daily rehearsal reminder, scheduled on this phone
//   push   sent by the server: a script finished importing, feedback on a run
//          or self-tape is ready, credits are running low or have renewed
// The server needs this phone's Expo push token and the topics it wants
// (`Push.register`). It sends with `channelId` set to one of CHANNELS below
// and `data.type` set to one of the types `openFromNotification` handles.

export interface NotificationPrefs {
  reminder: boolean;
  /** Local hour, 0–23, of the daily reminder. */
  reminderHour: number;
  scriptReady: boolean;
  feedbackReady: boolean;
  credits: boolean;
}

export const PREF_DEFAULTS: NotificationPrefs = { reminder: false, reminderHour: 19, scriptReady: true, feedbackReady: true, credits: true };

const PREFS_KEY = 'reherza.notifications';
const REMINDER_ID = 'rehearsal-reminder';

export async function loadPrefs(): Promise<NotificationPrefs> {
  const raw = await AsyncStorage.getItem(PREFS_KEY).catch(() => null);
  try { return { ...PREF_DEFAULTS, ...(raw ? JSON.parse(raw) : {}) }; } catch { return PREF_DEFAULTS; }
}

/** Saves the choices and applies them: reschedules the reminder and tells the server. */
export async function savePrefs(prefs: NotificationPrefs): Promise<void> {
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
  await applyReminder(prefs);
  await syncPush(prefs);
}

// ── Permission ───────────────────────────────────────────────────────────
export type Permission = 'granted' | 'denied' | 'undetermined';

export async function permission(): Promise<Permission> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

/** Shows the system prompt if it hasn't been answered yet; true when allowed. */
export async function askPermission(): Promise<boolean> {
  if ((await permission()) === 'granted') return true;
  const p = await Notifications.requestPermissionsAsync();
  if (p.granted) void syncPush();
  return p.granted;
}

const OFFERED_KEY = 'reherza.notifications.offered';

/** Once, at a moment worth hearing back about (a script importing), explains
 *  what notifications are for before the system prompt, which iOS shows only
 *  once. Never asks again after either answer; Settings has the switches. */
export async function offerNotifications(): Promise<void> {
  if ((await permission()) !== 'undetermined') return;
  if (await AsyncStorage.getItem(OFFERED_KEY).catch(() => '1')) return;
  AsyncStorage.setItem(OFFERED_KEY, '1').catch(() => {});
  Alert.alert(
    'Get notified when it’s ready?',
    'Importing can take a minute or two. Reherza can tell you when your script is ready, and when feedback on your rehearsals comes in.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Notify me', onPress: () => void askPermission() },
    ],
  );
}

// ── Local: the daily reminder ────────────────────────────────────────────
async function applyReminder(prefs: NotificationPrefs): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(REMINDER_ID).catch(() => {});
  if (!prefs.reminder) return;
  await Notifications.scheduleNotificationAsync({
    identifier: REMINDER_ID,
    content: {
      title: 'Time to rehearse',
      body: 'A few minutes with your scene partner keeps your lines fresh.',
      data: { type: 'reminder' },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: prefs.reminderHour, minute: 0, channelId: 'reminders' },
  });
}

// ── Push: this phone's token on the server ───────────────────────────────
// Kept in memory so sign-out can start the unregister call before the
// session token is cleared (api() reads it when called).
let pushToken: string | null = null;

/** Registers (or refreshes) this phone with the server. Never prompts. */
export async function syncPush(prefs?: NotificationPrefs): Promise<void> {
  if ((await permission()) !== 'granted') return;
  const p = prefs ?? (await loadPrefs());
  try {
    // Fails on simulators, and on Android until the build has Firebase set up.
    const { data } = await Notifications.getExpoPushTokenAsync();
    pushToken = data;
    await Push.register({
      token: data,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      topics: { scriptReady: p.scriptReady, feedbackReady: p.feedbackReady, credits: p.credits },
    });
  } catch (e) {
    diag('push.register.failed', { message: e instanceof Error ? e.message : String(e) });
  }
}

/** On sign-out: this phone stops getting the account's notifications. */
export function forgetDevice(): void {
  if (pushToken) Push.unregister(pushToken).catch(() => {});
  pushToken = null;
  Notifications.cancelScheduledNotificationAsync(REMINDER_ID).catch(() => {});
}

// ── Set-up and taps ──────────────────────────────────────────────────────
// Android groups notifications by channel in its Settings, so each kind can be
// silenced there too. Push messages must name one of these.
const CHANNELS: Array<[id: string, name: string]> = [
  ['reminders', 'Rehearsal reminders'],
  ['scripts', 'Script ready'],
  ['feedback', 'Feedback ready'],
  ['credits', 'Credits'],
];

let configured = false;
export function configureNotifications(): void {
  if (configured) return;
  configured = true;
  // In the app: show server updates as a banner; skip the reminder, since
  // the user is already here.
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const show = n.request.content.data?.type !== 'reminder';
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
  if (Platform.OS === 'android') {
    for (const [id, name] of CHANNELS) {
      Notifications.setNotificationChannelAsync(id, { name, importance: Notifications.AndroidImportance.DEFAULT }).catch(() => {});
    }
  }
}

/** Opens the screen a tapped notification is about. */
export function openFromNotification(
  response: Notifications.NotificationResponse,
  nav: NavigationContainerRefWithCurrent<RootStackParamList>,
): void {
  const d = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
  const projectId = str('projectId');
  const sessionId = str('sessionId');
  switch (d.type) {
    case 'script_ready':
      if (projectId) nav.navigate('ScriptDetail', { id: projectId });
      break;
    case 'feedback_ready':
      if (projectId && sessionId) nav.navigate('SessionResults', { projectId, sessionId });
      else if (projectId) nav.navigate('HistoryScript', { id: projectId });
      break;
    case 'credits':
      nav.navigate('Billing');
      break;
    default: // the reminder, or anything unknown: the app opens on Home
      break;
  }
}

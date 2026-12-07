import { useEffect, useRef } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { ensureMicPermission, micPermission, type MicPermission } from './audio';

// Permission flow shared by the rehearsal room and the Studio.
//
// Each permission is asked for straight away with the system prompt; on iOS
// it carries the short purpose string from app.json. Once a permission has
// been refused for good, the only fix is the system Settings screen, so that
// path gets its own dialog with a shortcut.

export type PermissionKind = 'microphone' | 'camera';

const COPY: Record<PermissionKind, { settingsTitle: string; settingsBody: string }> = {
  microphone: {
    settingsTitle: 'Microphone is off for Reherza',
    settingsBody: 'Turn it on in Settings, or rehearse by tapping Done Speaking after each line.',
  },
  camera: {
    settingsTitle: 'Camera or microphone is off for Reherza',
    settingsBody: 'Self-tapes need both. Turn them on in Settings.',
  },
};

/** The permanently-denied dialog, with a jump to the app's Settings page.
 *  Resolves true when the user went to Settings. */
export function openSettingsForPermission(kind: PermissionKind): Promise<boolean> {
  const c = COPY[kind];
  return new Promise((resolve) =>
    Alert.alert(c.settingsTitle, c.settingsBody, [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Open Settings', onPress: () => { Linking.openSettings().catch(() => {}); resolve(true); } },
    ], { cancelable: true, onDismiss: () => resolve(false) })
  );
}

/** Microphone: the system prompt, or straight to Settings when already
 *  refused. 'settings': the user went there; the answer comes when
 *  they return (useOnForeground), so the caller should wait for that. */
export async function askMicrophone(): Promise<MicPermission | 'settings'> {
  const current = await micPermission();
  if (current === 'granted') return current;
  if (current === 'denied') return (await openSettingsForPermission('microphone')) ? 'settings' : current;
  return ensureMicPermission();
}

/** Runs `fn` whenever the app returns to the foreground, e.g. from Settings,
 *  where a permission may have been turned on. (Turning one off makes iOS and
 *  Android close the app, so it starts afresh instead.) */
export function useOnForeground(fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') latest.current(); });
    return () => sub.remove();
  }, []);
}

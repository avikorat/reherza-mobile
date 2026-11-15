import React, { memo, useSyncExternalStore } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';

// How many of the current line's words the actor has said (see
// followProgress). Recognition partials arrive several times a second; the
// store only notifies when the count changes, and only the line re-renders —
// not the whole rehearsal or camera screen.
export function createSpokenStore() {
  let value = 0;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (v: number) => { if (v === value) return; value = v; subs.forEach((f) => f()); },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
export type SpokenStore = ReturnType<typeof createSpokenStore>;

// A line that lights up word by word as the actor says it — the web's live
// follow-along. Words already said take `heardColor`; the rest stay as styled.
export default memo(function SpokenLine({ text, store, heardColor, style }: {
  text: string;
  store: SpokenStore;
  heardColor: string;
  style?: StyleProp<TextStyle>;
}) {
  const progress = useSyncExternalStore(store.subscribe, store.get);
  if (!progress) return <Text style={style}>{text}</Text>;
  const words = text.trim().split(/\s+/);
  return (
    <Text style={style}>
      <Text style={{ color: heardColor }}>{words.slice(0, progress).join(' ')}</Text>
      {progress < words.length ? ` ${words.slice(progress).join(' ')}` : ''}
    </Text>
  );
});

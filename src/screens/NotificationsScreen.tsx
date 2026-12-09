import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Switch, Linking } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import PickerSheet from '../components/PickerSheet';
import { ListRow, NavBar, SectionTitle } from '../components/Bits';
import { useTheme } from '../ThemeContext';
import { useOnForeground } from '../lib/permissions';
import { askPermission, loadPrefs, permission, savePrefs, syncPush, type NotificationPrefs, type Permission } from '../lib/notifications';
import { material, md, palette, typo } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Notifications'>;

const HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 6 AM – 11 PM
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

type Toggle = 'reminder' | 'scriptReady' | 'feedbackReady' | 'credits';

export default function NotificationsScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [perm, setPerm] = useState<Permission | null>(null);
  const [pickingTime, setPickingTime] = useState(false);

  const refreshPerm = useCallback(() => { permission().then(setPerm).catch(() => {}); }, []);
  useEffect(() => { loadPrefs().then(setPrefs); refreshPerm(); }, [refreshPerm]);
  // Back from the Settings app: they may have turned notifications on.
  useOnForeground(() => { refreshPerm(); void syncPush(); });

  const update = async (patch: Partial<NotificationPrefs>) => {
    if (!prefs) return;
    const turningOn = Object.values(patch).some((v) => v === true);
    if (turningOn && perm !== 'granted') {
      const ok = await askPermission();
      refreshPerm();
      if (!ok) return;
    }
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await savePrefs(next);
  };

  if (!prefs || !perm) return <Screen padded={false}><NavBar title={material ? 'Notifications' : undefined} onBack={() => navigation.goBack()} /></Screen>;

  const on = (k: Toggle) => perm === 'granted' && prefs[k];
  const toggleRow = (k: Toggle, title: string, subtitle: string, divider = true) => (
    <ListRow
      title={title}
      subtitle={subtitle}
      divider={divider}
      trailing={
        <Switch
          value={on(k)}
          onValueChange={(v) => void update({ [k]: v })}
          accessibilityLabel={title}
          trackColor={{ true: theme.accent, false: theme.borderStrong }}
          thumbColor={material ? palette.white : undefined}
        />
      }
    />
  );

  return (
    <Screen padded={false}>
      <NavBar title={material ? 'Notifications' : undefined} onBack={() => navigation.goBack()} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 8 }}>
        {!material ? <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">Notifications</Text> : null}

        {perm === 'denied' ? (
          <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: 14, padding: 16, marginTop: 8, gap: 4 }}>
            <Text style={[material ? md.rowTitle : typo.rowTitle, { color: theme.text }]}>Notifications are off for Reherza</Text>
            <Text style={[material ? md.body : typo.small, { color: theme.muted }]}>Turn them on in your phone's Settings to get reminders and updates.</Text>
            <ListRow title="Open Settings" trailing="chevron" divider={false} onPress={() => void Linking.openSettings().catch(() => {})} />
          </View>
        ) : null}

        <SectionTitle title="Reminders" style={{ marginTop: 8 }} />
        {toggleRow('reminder', 'Daily reminder', 'A nudge to rehearse at the same time each day.', on('reminder'))}
        {on('reminder') ? (
          <ListRow title="Time" value={hourLabel(prefs.reminderHour)} trailing="chevron" divider={false} onPress={() => setPickingTime(true)} accessibilityLabel={`Reminder time, ${hourLabel(prefs.reminderHour)}`} />
        ) : null}

        <SectionTitle title="Updates" style={{ marginTop: 16 }} />
        {toggleRow('scriptReady', 'Script ready', 'When a script you added has finished importing.')}
        {toggleRow('feedbackReady', 'Feedback ready', 'When the feedback on a rehearsal or self-tape is in.')}
        {toggleRow('credits', 'Credits', 'When your credits are running low or have renewed.', false)}
      </ScrollView>

      <PickerSheet
        open={pickingTime}
        title="Reminder time"
        options={HOURS.map((h) => ({ value: String(h), label: hourLabel(h) }))}
        value={String(prefs.reminderHour)}
        onPick={(v) => void update({ reminderHour: Number(v) })}
        onClose={() => setPickingTime(false)}
      />
    </Screen>
  );
}

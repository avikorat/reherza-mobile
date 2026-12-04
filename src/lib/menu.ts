import { ActionSheetIOS, Alert, Platform } from 'react-native';

export interface MenuItem { label: string; onPress: () => void; destructive?: boolean }

// The "…" menus: the system action sheet on iOS, a dialog on Android.
// ponytail: Android's dialog shows at most 3 buttons (2 items + Cancel); swap in
// a bottom sheet if a menu ever needs more.
export function showMenu(items: MenuItem[], title?: string) {
  if (Platform.OS === 'ios') {
    const destructive = items.findIndex((i) => i.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...items.map((i) => i.label), 'Cancel'],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: destructive >= 0 ? destructive : undefined,
      },
      (n) => { if (n < items.length) items[n].onPress(); }
    );
    return;
  }
  Alert.alert(title ?? '', undefined, [
    { text: 'Cancel', style: 'cancel' },
    ...items.map((i) => ({ text: i.label, style: i.destructive ? ('destructive' as const) : ('default' as const), onPress: i.onPress })),
  ], { cancelable: true });
}

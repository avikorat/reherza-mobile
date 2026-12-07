import React from 'react';
import { View, Text } from 'react-native';
import { useTheme } from '../ThemeContext';
import { creditsLabel, formatCredits } from '../lib/format';
import { fonts, radii, material, md, mdShape, typo } from '../theme';
import { ProgressBar } from './Bits';
import type { UsageInfo } from '../types';

// The web's UsageMeter: a quiet line while credits are healthy, a tinted card
// at ≤20% left, on purchased credits, or exhausted. Copy is the web's
// billing-locked variant — the app never points at an upgrade (store rules).
export default function UsageMeter({ usage }: { usage: UsageInfo | null }) {
  const { theme } = useTheme();
  if (!usage || usage.creditsRemainingMilli === undefined) return null;
  const remaining = usage.creditsRemainingMilli;
  const plan = usage.creditLimitMilli ?? 0;
  const purchased = usage.purchasedMilli ?? 0;
  const exhausted = usage.creditsExhausted ?? remaining <= 0;
  const share = plan > 0 ? remaining / plan : 0;
  const warning = !exhausted && share <= 0.2;
  const onPurchased = !exhausted && purchased > 0 && remaining <= purchased;

  if (!warning && !exhausted && !onPurchased) {
    // The balance in large type over a blue bar on a Highlight Blue card
    // (iOS v7 and Android Material review, 02).
    return (
      <View style={{ backgroundColor: theme.accentSurface, borderRadius: mdShape.card, padding: 16, gap: 4 }} accessible accessibilityLabel={`Available credits: ${formatCredits(remaining)} of ${formatCredits(plan)}`}>
        <Text style={[typo.label, { color: theme.text }]}>Available credits</Text>
        <Text style={[material ? md.headline : typo.titleLarge, { color: theme.text, fontVariant: ['tabular-nums'] }]}>{formatCredits(remaining)} / {formatCredits(plan)}</Text>
        <View style={{ marginTop: 6 }}><ProgressBar progress={share} height={6} /></View>
        {purchased > 0 ? <Text style={[typo.body, { color: theme.muted, marginTop: 6 }]}>Plus {creditsLabel(purchased)} purchased</Text> : null}
      </View>
    );
  }

  const fg = exhausted ? theme.destructive : theme.warning;
  const percent = exhausted ? 1 : Math.min(1, Math.max(0, 1 - share));
  return (
    <View accessibilityRole="summary" style={{ borderRadius: radii.card, borderWidth: 1, borderColor: fg, backgroundColor: exhausted ? theme.destructiveBg : theme.warningBg, paddingHorizontal: 16, paddingVertical: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
        <Text style={{ flex: 1, ...fonts.bold, fontSize: 13.5, color: fg }}>
          {onPurchased ? "You're on purchased credits" : exhausted ? "You've used all of this month's credits" : `${creditsLabel(remaining)} left this month`}
        </Text>
        <Text style={{ ...fonts.semibold, fontSize: 12, color: fg }}>{formatCredits(remaining)}</Text>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.surfaceAlt, overflow: 'hidden' }}>
        <View style={{ height: '100%', width: `${percent * 100}%`, backgroundColor: exhausted ? theme.destructive : theme.warningFill }} />
      </View>
      <Text style={{ ...fonts.regular, fontSize: 12, lineHeight: 17, color: fg, marginTop: 9 }}>
        {onPurchased
          ? `This month's plan allowance is used up — you're now rehearsing on your ${creditsLabel(purchased)}.`
          : exhausted
            ? 'You can still rehearse your existing scripts, but adding new ones and end-of-session scoring are paused until next month.'
            : 'Each credit covers one page of script — its voices and its first analysis included.'}
      </Text>
    </View>
  );
}

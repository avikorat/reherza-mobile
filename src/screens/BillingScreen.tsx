import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import { BackButton, ProgressBar } from '../components/Bits';
import { useTheme } from '../ThemeContext';
import { Billing, Usage } from '../api';
import { useAuth } from '../AuthContext';
import { creditsLabel, formatCredits } from '../lib/format';
import {
  fonts,
  radii,
  palette,
  brandGradient,
  brandGradientLocations,
  diagonalStart,
  diagonalEnd,
  PRESS_OPACITY,
} from '../theme';
import type { CreditStatus, RootStackParamList, Subscription, UsageInfo } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Billing'>;

export default function BillingScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const locked = !!user?.billingLocked;
  const [sub, setSub] = useState<Subscription | null | undefined>(undefined); // undefined = loading
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [credits, setCredits] = useState<CreditStatus | null>(null);

  const load = useCallback(() => {
    Billing.subscription().then(setSub).catch(() => setSub(null));
    Billing.credits().then(setCredits).catch(() => setCredits(null));
    Usage.me().then(setUsage).catch(() => {});
  }, []);
  useFocusEffect(load);

  // Purchases happen outside the app (see the Billing note in src/api), so the
  // only subscription action offered here is stopping one.
  const cancel = () => {
    Alert.alert(
      'Cancel subscription?',
      sub?.currentPeriodEnd
        ? `You keep your plan until ${new Date(sub.currentPeriodEnd).toLocaleDateString()}, then move to the free allowance.`
        : 'Your plan ends at the close of the current billing period.',
      [
        { text: 'Keep plan', style: 'cancel' },
        {
          text: 'Cancel subscription',
          style: 'destructive',
          onPress: async () => {
            try {
              await Billing.cancel(true);
              load();
            } catch (e) {
              Alert.alert('Could not cancel', e instanceof Error ? e.message : 'Unknown error');
            }
          },
        },
      ]
    );
  };

  const plan = usage?.creditLimitMilli ?? 0;
  const remaining = usage?.creditsRemainingMilli;
  const usedPct = plan > 0 && remaining !== undefined ? Math.min(1, Math.max(0, 1 - remaining / plan)) : 0;
  const canCancel = !locked && !!sub && sub.status === 'active' && !sub.cancelAtPeriodEnd;

  return (
    <Screen padded={false}>
      {/* The header stays put while the page scrolls. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingTop: 8, paddingBottom: 8 }}>
        <BackButton onPress={() => navigation.goBack()} />
        <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">Billing</Text>
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 40, gap: 16 }}
      >

        {/* Current plan card — the palette guide's "Gradient Hero Card": one of
            the few surfaces the brand sweep is reserved for, on the 135° angle
            that reads better across a rectangle. */}
        <LinearGradient
          colors={brandGradient}
          locations={brandGradientLocations}
          start={diagonalStart}
          end={diagonalEnd}
          style={styles.hero}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View>
              <Text style={styles.heroEyebrow}>CURRENT PLAN</Text>
              <Text style={styles.heroPlan}>
                {locked ? 'Testing plan' : sub === undefined ? '…' : sub?.planDetails?.name || sub?.plan || 'Free'}
              </Text>
            </View>
          </View>
          <Text style={styles.heroMeta}>
            {locked
              ? "Reherza is in testing, so it's free and plan changes are turned off for now. Your usage limits are managed by our team — reach out if you need more."
              : sub?.currentPeriodEnd
              ? `${sub.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${new Date(sub.currentPeriodEnd).toLocaleDateString()}`
              : 'Free allowance · resets monthly'}
          </Text>
        </LinearGradient>

        {/* Credits — the unit the server enforces; never derived from characters. */}
        {usage && remaining !== undefined ? (
          <View style={{ gap: 9 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={{ ...fonts.bold, fontSize: 13, color: theme.text }}>Credits</Text>
              <Text style={{ ...fonts.regular, fontSize: 12, color: theme.muted }}>
                {creditsLabel(remaining)} left of {formatCredits(plan)} this month
              </Text>
            </View>
            <ProgressBar progress={usedPct} />
            <Text style={{ ...fonts.regular, fontSize: 11.5, lineHeight: 16, color: theme.muted }}>
              Each credit covers one page of script — its voices and its first analysis included.
              {usage.purchasedMilli ? ` Plus ${creditsLabel(usage.purchasedMilli)} purchased.` : ''}
            </Text>
          </View>
        ) : null}

        {credits?.enabled && credits.balance.milli > 0 ? (
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={{ ...fonts.bold, fontSize: 13, color: theme.text }}>Extra credits</Text>
              <Text style={{ ...fonts.regular, fontSize: 12, color: theme.muted }}>
                {(credits.balance.milli / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} left
              </Text>
            </View>
            {credits.balance.expiresSoonestAt ? (
              <Text style={{ ...fonts.regular, fontSize: 11, color: theme.muted }}>
                Next expiry {new Date(credits.balance.expiresSoonestAt).toLocaleDateString()}
              </Text>
            ) : null}
          </View>
        ) : null}

        {canCancel ? (
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={cancel} accessibilityRole="button" style={{ alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ ...fonts.semibold, fontSize: 12.5, color: theme.muted }}>Cancel subscription</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { ...fonts.heavy, fontSize: 24, letterSpacing: -0.5 },
  hero: {
    borderRadius: radii.card,
    padding: 18,
    shadowColor: palette.blue,
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  // Supporting copy on a gradient surface steps down in opacity rather than to
  // a grey that would fight the sweep (the web's `.grad-surface-sub`).
  heroEyebrow: { ...fonts.bold, fontSize: 11, letterSpacing: 1.4, color: 'rgba(255,255,255,0.85)' },
  heroPlan: { ...fonts.heavy, fontSize: 30, letterSpacing: -0.7, color: palette.white, marginTop: 4 },
  heroMeta: { ...fonts.regular, fontSize: 12, color: 'rgba(255,255,255,0.9)', marginTop: 16 },
});

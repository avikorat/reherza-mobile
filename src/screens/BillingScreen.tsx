import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import { useToast } from '../components/Toast';
import { BackButton, ProgressBar, SectionTitle, TextButton } from '../components/Bits';
import { useTheme } from '../ThemeContext';
import { Billing, Usage } from '../api';
import { useAuth } from '../AuthContext';
import { creditsLabel, formatCredits, purchaseMessage } from '../lib/format';
import { buy, loadStore, manageSubscription, onPurchase, restore, storeAvailable, type Offer, type Store } from '../lib/store';
import { LEGAL_DOCUMENTS } from '../legal';
import {
  fonts,
  radii,
  palette,
  brandGradient,
  brandGradientLocations,
  diagonalStart,
  diagonalEnd,
  PRESS_OPACITY,
  typo,
} from '../theme';
import type { CreditStatus, RootStackParamList, Subscription, UsageInfo } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Billing'>;

export default function BillingScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const locked = !!user?.billingLocked;
  const [sub, setSub] = useState<Subscription | null | undefined>(undefined); // undefined = loading
  // Until the current plan is known, no subscription is offered: a web
  // subscriber must not end up paying twice.
  const [subKnown, setSubKnown] = useState(false);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [credits, setCredits] = useState<CreditStatus | null>(null);

  const load = useCallback(() => {
    Billing.subscription()
      .then((s) => { setSub(s); setSubKnown(true); })
      .catch(() => { setSub(null); setSubKnown(false); });
    Billing.credits().then(setCredits).catch(() => setCredits(null));
    Usage.me().then(setUsage).catch(() => {});
  }, []);
  useFocusEffect(load);

  const toast = useToast();
  const [store, setStore] = useState<Store | null | undefined>(undefined); // undefined = loading, null = failed
  const [busy, setBusy] = useState<string | null>(null); // product id, or 'restore'
  const working = useRef(false); // a second tap can land before `busy` renders
  const loadOffers = useCallback(() => {
    if (!storeAvailable || locked) return;
    setStore((s) => s ?? undefined); // keep what's listed while it refreshes
    loadStore().then(setStore).catch(() => setStore((s) => s ?? null));
  }, [locked]);
  useFocusEffect(loadOffers);
  // A purchase can also settle later (approval, renewal, a retried payment).
  useFocusEffect(useCallback(() => onPurchase(load), [load]));

  const run = async (id: string, action: () => Promise<void>, failTitle: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(id);
    try {
      await action();
    } catch (e) {
      toast({ title: failTitle, description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      working.current = false;
      setBusy(null);
      load();
    }
  };
  const purchase = (offer: Offer) =>
    run(offer.productId, async () => {
      if (!store) return;
      const message = purchaseMessage((await buy(offer, store.appAccountToken)).status, offer.type);
      if (message) toast(message);
    }, "Couldn't complete the purchase");
  const restoreAll = () =>
    run('restore', async () => {
      toast({ title: (await restore()) ? 'Purchases restored' : 'No purchases to restore' });
    }, "Couldn't restore purchases");

  // Web (Stripe) subscriptions only; Apple's are managed with Apple.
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
  const viaApple = sub?.provider === 'apple';
  const payingOnWeb = !!sub && !viaApple && ['active', 'trialing', 'past_due'].includes(sub.status) && sub.planDetails?.priceAmount !== 0;
  const offers = locked ? [] : store?.offers ?? [];
  const plans = subKnown && !payingOnWeb ? offers.filter((o) => o.type === 'subscription') : [];
  const packs = offers.filter((o) => o.type === 'credits');
  const canCancel = !locked && !viaApple && !!sub && sub.status === 'active' && !sub.cancelAtPeriodEnd;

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
                {creditsLabel(remaining)} left{remaining <= plan ? ` of ${formatCredits(plan)} this month` : ''}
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

        {store === undefined && storeAvailable && !locked ? <ActivityIndicator color={theme.muted} /> : null}
        {store === null ? (
          <View>
            <Text style={[typo.body, { color: theme.muted }]}>Couldn't load plans and credits from the App Store.</Text>
            <TextButton align="left" label="Try again" onPress={loadOffers} />
          </View>
        ) : null}

        {plans.length ? (
          <View style={{ gap: 10 }}>
            <SectionTitle title="Plans" />
            {plans.map((o) => (
              <OfferRow
                key={o.productId}
                offer={o}
                detail={`${creditsLabel(o.creditsMilli)} a month`}
                current={viaApple && !!o.planId && o.planId === sub?.planId}
                busy={busy === o.productId}
                disabled={busy !== null}
                onPress={() => purchase(o)}
              />
            ))}
            <Text style={[typo.small, { color: theme.muted }]}>
              Subscriptions renew automatically at the price shown until you cancel. Payment is charged to your Apple Account. Cancel at least 24 hours before the renewal date in your App Store settings.
            </Text>
          </View>
        ) : null}

        {packs.length ? (
          <View style={{ gap: 10 }}>
            <SectionTitle title="Extra credits" />
            {packs.map((o) => (
              <OfferRow
                key={o.productId}
                offer={o}
                detail={[creditsLabel(o.creditsMilli), credits?.validityDays ? `valid ${credits.validityDays} days` : 'one-time purchase'].join(' · ')}
                busy={busy === o.productId}
                disabled={busy !== null}
                onPress={() => purchase(o)}
              />
            ))}
          </View>
        ) : null}

        {offers.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 20 }}>
            <TextButton label={busy === 'restore' ? 'Restoring…' : 'Restore purchases'} onPress={restoreAll} />
            {LEGAL_DOCUMENTS.filter((d) => d.id !== 'community').map((d) => (
              <TextButton key={d.id} label={d.id === 'eula' ? 'Terms of Use' : d.id === 'refund' ? 'Refund policy' : d.title} onPress={() => navigation.navigate('Legal', { docId: d.id })} />
            ))}
          </View>
        ) : null}

        {viaApple && !locked ? (
          <TextButton label="Manage subscription" onPress={() => void manageSubscription().catch(() => toast({ title: 'Open Settings › Apple Account › Subscriptions to manage your plan.' }))} />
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

// One thing to buy: what it is on the left, Apple's price on the right.
function OfferRow({ offer, detail, current, busy, disabled, onPress }: {
  offer: Offer;
  detail: string;
  current?: boolean;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const price = [offer.price, offer.period].filter(Boolean).join(' ');
  return (
    <TouchableOpacity
      activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled || current}
      accessibilityRole="button"
      accessibilityLabel={current ? `${offer.name}, ${detail}, current plan` : `${offer.name}, ${detail}, ${price}`}
      accessibilityState={{ disabled: disabled || !!current, busy }}
    >
      <Card selected={current} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
        <View style={{ flex: 1 }}>
          <Text style={[typo.rowTitle, { color: theme.text }]}>{offer.name}</Text>
          <Text style={[typo.small, { color: theme.muted, marginTop: 2 }]}>{detail}</Text>
        </View>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[typo.rowTitle, { color: current ? theme.muted : theme.accent }]}>{current ? 'Current' : offer.price}</Text>
            {offer.period && !current ? <Text style={[typo.small, { color: theme.muted }]}>{offer.period}</Text> : null}
          </View>
        )}
      </Card>
    </TouchableOpacity>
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

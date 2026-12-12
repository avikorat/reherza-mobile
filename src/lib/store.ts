// App Store purchases (iOS): subscriptions and one-time credit packs.
//
// The server owns the catalogue (which products, what they grant) and grants
// the purchase; Apple owns names and prices. A transaction is finished only
// after the server answers `entitled`, so a purchase that fails halfway stays
// with Apple and is retried at the next launch or return to the app. Nothing
// here adds credits by itself. Server contract: DOCS/apple-purchases-backend.md.
import { AppState, Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import {
  createPurchaseFlow,
  deepLinkToSubscriptions,
  ErrorCode,
  fetchProducts,
  initConnection,
  isUserCancelledError,
  requestPurchase,
  restorePurchases,
  toPurchaseConfirmationRequest,
  type Purchase,
  type PurchaseFlow,
  type PurchaseFlowStatus,
} from 'expo-iap';
import { ApiError, Billing } from '../api';
import type { AppleProduct } from '../types';
import { diag } from './diag';
import { billingPeriodLabel } from './format';

/** False on Android and in Expo Go, which doesn't contain the native module. */
export const storeAvailable = Platform.OS === 'ios' && requireOptionalNativeModule('ExpoIap') != null;

export interface Offer extends AppleProduct {
  name: string;
  /** Apple's localized price, e.g. "$9.99". */
  price: string;
  /** "per month" on a subscription. */
  period?: string;
}

export interface Store {
  appAccountToken: string;
  offers: Offer[];
}

let connection: Promise<unknown> | null = null;
const connect = () =>
  (connection ??= initConnection()
    .then((ok) => { if (!ok) throw new Error("Can't reach the App Store."); })
    .catch((e) => { connection = null; throw e; }));

let flow: PurchaseFlow<Purchase> | null = null;

/** Handles purchases for the signed-in account. Returns the function that stops it. */
export function startStore(): () => void {
  if (!storeAvailable) return () => {};
  const f = createPurchaseFlow({
    confirmWithBackend: (purchase) => Billing.appleConfirm(toPurchaseConfirmationRequest(purchase)),
    isConsumable: () => false, // only Android finishes consumables differently
  });
  flow = f;
  // Picks up renewals, approved Ask to Buy purchases and unconfirmed payments.
  const recover = () => {
    connect().then(() => f.recoverPurchases()).catch((e) => diag('store.recoverFailed', { error: String(e?.message ?? e) }));
  };
  const unsubscribe = f.subscribe(({ purchase, status }) => diag('store.purchase', { product: purchase.productId, status: status.status }));
  recover();
  const foreground = AppState.addEventListener('change', (s) => { if (s === 'active') recover(); });
  return () => {
    foreground.remove();
    unsubscribe();
    f.dispose();
    if (flow === f) flow = null;
  };
}

/** Calls `listener` whenever any purchase settles, including ones found later. */
export const onPurchase = (listener: () => void): (() => void) => flow?.subscribe(listener) ?? (() => {});

/** What can be bought right now: empty until the server lists products. */
export async function loadStore(): Promise<Store> {
  const none: Store = { appAccountToken: '', offers: [] };
  if (!storeAvailable) return none;
  let catalog;
  try {
    catalog = await Billing.appleProducts();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return none; // server without Apple purchases
    throw e;
  }
  // The token ties a payment to this account; without it nothing may be sold.
  if (!catalog?.appAccountToken || !catalog.products?.length) return none;
  await connect();
  const listed = (await fetchProducts({ skus: catalog.products.map((p) => p.productId), type: 'all' })) ?? [];
  const byId = new Map(listed.map((p) => [p.id, p]));
  const offers = catalog.products.flatMap((p): Offer[] => {
    const s = byId.get(p.productId);
    if (!s) { diag('store.notListed', { product: p.productId }); return []; }
    return [{
      ...p,
      name: s.displayName || s.title,
      price: s.displayPrice,
      period: s.platform === 'ios' && s.type === 'subs'
        ? billingPeriodLabel(s.subscriptionPeriodUnitIOS, s.subscriptionPeriodNumberIOS)
        : undefined,
    }];
  });
  return { appAccountToken: catalog.appAccountToken, offers };
}

/** Opens Apple's payment sheet and has the server confirm the result. Throws when the payment itself failed. */
export async function buy(offer: Offer, appAccountToken: string): Promise<PurchaseFlowStatus | { status: 'cancelled' }> {
  if (!flow) throw new Error('Purchases are not available right now.');
  const request = { apple: { sku: offer.productId, appAccountToken } };
  try {
    const result = await requestPurchase(offer.type === 'credits' ? { type: 'in-app', request } : { type: 'subs', request });
    const bought = [result].flat().filter((p): p is Purchase => !!p);
    const purchase = bought.find((p) => p.productId === offer.productId) ?? bought[0];
    return purchase ? await flow.processPurchase(purchase) : { status: 'store_pending' };
  } catch (e) {
    if (isUserCancelledError(e)) return { status: 'cancelled' };
    const code = (e as { code?: string }).code;
    if (code === ErrorCode.DeferredPayment || code === ErrorCode.Pending) return { status: 'store_pending' };
    throw e;
  }
}

/** Re-checks everything this Apple account bought; true when something is active on this account. */
export async function restore(): Promise<boolean> {
  if (!flow) return false;
  await connect();
  await restorePurchases();
  const outcomes = await flow.recoverPurchases({ includeFinished: true });
  const failed = outcomes.find((o) => o.status.status === 'failed');
  const restored = outcomes.some((o) => o.status.status === 'entitled');
  if (failed && !restored) throw new Error("We couldn't check your purchases. Try again.");
  return restored;
}

/** Apple's own page: only Apple can cancel or change an App Store subscription. */
export const manageSubscription = (): Promise<unknown> =>
  storeAvailable ? deepLinkToSubscriptions() : Linking.openURL('https://apps.apple.com/account/subscriptions');

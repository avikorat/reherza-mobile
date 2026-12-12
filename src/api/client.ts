import * as SecureStore from 'expo-secure-store';
import { API_URL } from '../config';

// The JWT lives in the platform keystore (iOS Keychain / Android Keystore)
// via expo-secure-store — never in plaintext storage.
const TOKEN_KEY = 'reherza.token';
let authToken: string | null = null;

export async function loadToken(): Promise<string | null> {
  authToken = await SecureStore.getItemAsync(TOKEN_KEY);
  return authToken;
}

export async function setToken(token: string | null): Promise<void> {
  authToken = token;
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export function getToken(): string | null {
  return authToken;
}

// A signed-in request refused with 401: the session is no longer valid (it
// expired, or the account was signed out elsewhere). The app signs out.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  status: number; // 0 = network failure
  body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  timeout?: number;
}

// Core fetch wrapper. Throws ApiError on any non-2xx or network failure so
// screens can branch on `err.status` (401 → sign out, 402 → Billing, …).
export async function api<T = unknown>(
  path: string,
  { method = 'GET', body, timeout = 60000 }: RequestOptions = {}
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(0, "Can't reach the Reherza server. Check your connection.", null);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && authToken && path !== '/auth/logout') onUnauthorized?.();
    const serverMessage =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : null;
    // The server's limit messages are shared with the web and say "Upgrade your
    // plan" / "Buy extra credits", meaning the web checkout (App Store 3.1.1 / Play
    // payments policy), so those sentences are dropped and the rest is kept.
    const storeSafe = serverMessage
      ?.replace(/[^.!?]*\b(upgrade|buy|purchase)\b[^.!?]*[.!?]?/gi, '')
      .trim();
    const message =
      storeSafe ||
      (serverMessage ? "You've reached your plan's limit for now. Your allowance resets monthly." : null) ||
      (res.status === 429
        ? 'Too many requests — give it a moment.'
        : `Request failed (${res.status})`);
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}

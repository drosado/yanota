/** Connected Google accounts (per browser), and connecting one through a sign-in window. */
import { useSyncExternalStore } from 'react';
import { appUrl } from '../app';
import { BUILTIN_GOOGLE_CLIENT_ID } from '../config';
import { GoogleApi, googleAuthUrl, parseGoogleRedirect, revokeGoogleToken } from '../core/google';

export interface GoogleAccount {
  email: string;
  accessToken: string;
  /** epoch ms */
  expiresAt: number;
}

const ACCOUNTS = 'yanota.google.accounts';
const CLIENT_ID = 'yanota.google.clientId';
/** BroadcastChannel from the sign-in window (`/auth/google`) to the window that opened it. */
export const GOOGLE_AUTH_CHANNEL = 'yanota.google.auth';

export const googleRedirectUri = () => appUrl('/auth/google');

/** The client ID this build was made with (VITE_GOOGLE_CLIENT_ID) or yanota's own; may be empty. */
export function buildGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || BUILTIN_GOOGLE_CLIENT_ID;
}

/** Per-browser override (Settings → Google → Advanced); empty when not set. */
export function getGoogleClientIdOverride(): string {
  return localStorage.getItem(CLIENT_ID) ?? '';
}

export function getGoogleClientId(): string {
  return getGoogleClientIdOverride() || buildGoogleClientId();
}

export function setGoogleClientId(id: string) {
  if (id.trim()) localStorage.setItem(CLIENT_ID, id.trim());
  else localStorage.removeItem(CLIENT_ID);
}

/** A token within a minute of expiry counts as expired. */
export function isExpired(a: Pick<GoogleAccount, 'expiresAt'>, now = Date.now()): boolean {
  return a.expiresAt - 60_000 <= now;
}

function load(): GoogleAccount[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(ACCOUNTS) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter(
      (a): a is GoogleAccount =>
        !!a && typeof a.email === 'string' && typeof a.accessToken === 'string' && typeof a.expiresAt === 'number',
    );
  } catch {
    return [];
  }
}

let accounts: GoogleAccount[] | null = null;
const listeners = new Set<() => void>();

function save(next: GoogleAccount[]) {
  accounts = next;
  localStorage.setItem(ACCOUNTS, JSON.stringify(next));
  for (const l of listeners) l();
}

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const googleAccounts = {
  list(): GoogleAccount[] {
    return (accounts ??= load());
  },
  get(email: string): GoogleAccount | undefined {
    return googleAccounts.list().find((a) => sameEmail(a.email, email));
  },
  /** Adds the account, or replaces the one with the same email (case-insensitive). */
  put(account: GoogleAccount) {
    const list = googleAccounts.list();
    const i = list.findIndex((a) => sameEmail(a.email, account.email));
    save(i < 0 ? [...list, account] : list.map((a, j) => (j === i ? account : a)));
  },
  /** Forgets the account and revokes its token at Google if it is still valid. */
  async disconnect(email: string) {
    const a = googleAccounts.get(email);
    save(googleAccounts.list().filter((x) => !sameEmail(x.email, email)));
    if (a && !isExpired(a)) await revokeGoogleToken(a.accessToken).catch((e) => console.warn('[yanota] revoking the Google token failed', e));
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** Re-reads storage (another tab changed it, or a test reset it). */
  reload() {
    accounts = null;
    for (const l of listeners) l();
  },
};

window.addEventListener('storage', (e) => {
  if (e.key === ACCOUNTS || e.key === null) googleAccounts.reload();
});

export function useGoogleAccounts(): GoogleAccount[] {
  return useSyncExternalStore(googleAccounts.subscribe, googleAccounts.list);
}

function randomState(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Opens Google's sign-in in a new window and resolves with the connected account once it returns
 * to `/auth/google`. `loginHint` (an email) reconnects that account; without it Google lets the user
 * choose. Rejects when the window is blocked, Google reports an error, or `signal` aborts.
 */
export async function connectGoogle(opts: { loginHint?: string; signal?: AbortSignal } = {}): Promise<GoogleAccount> {
  const clientId = getGoogleClientId();
  if (!clientId) throw new Error('No Google client ID is configured');
  const state = randomState();
  const channel = new BroadcastChannel(GOOGLE_AUTH_CHANNEL);
  try {
    const fragment = new Promise<string>((resolve, reject) => {
      channel.onmessage = (e: MessageEvent<{ fragment?: unknown }>) => {
        const f = typeof e.data?.fragment === 'string' ? e.data.fragment : '';
        // Replies to other sign-in attempts (another tab) carry another state.
        if (new URLSearchParams(f.replace(/^#/, '')).get('state') === state) resolve(f);
      };
      if (opts.signal?.aborted) reject(new Error('Sign-in cancelled'));
      opts.signal?.addEventListener('abort', () => reject(new Error('Sign-in cancelled')));
    });
    const popup = window.open(googleAuthUrl({ clientId, redirectUri: googleRedirectUri(), state, loginHint: opts.loginHint }), 'yanota-google', 'popup,width=480,height=640');
    if (!popup) throw new Error('The sign-in window was blocked; allow pop-ups for this site and try again');
    const token = parseGoogleRedirect(await fragment, state);
    const account = { email: await new GoogleApi(token.accessToken).email(), ...token };
    googleAccounts.put(account);
    return account;
  } finally {
    channel.close();
  }
}

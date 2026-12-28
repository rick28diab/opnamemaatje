// Boya OS via de officiele, alleen-lezen MCP-server (OAuth 2.0 + PKCE).
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { AppState, Linking } from 'react-native';
import Loopback from '../../modules/loopback';
import { callbackCode, parseRpc, toolPayload } from './pure';

const BASE = 'https://mcp.boyaos.com';
// Boya's Google- en Apple-knoppen openen een pop-up en die werkt alleen in Safari zelf. Daarom loopt het
// inloggen via Safari en vangt de app de terugkeer op localhost op (RFC 8252). Dit is de link terug.
const APP_URL = 'nl.readvanes.opnamemaatje:/oauth';
const SCOPE = 'mcp.boyaos.com:read offline_access';
const KEY = 'boya.session';

type Session = { clientId: string; accessToken: string; refreshToken?: string; expiresAt: number };
export class SignedOut extends Error { constructor() { super('Log opnieuw in bij Boya'); this.name = 'SignedOut'; } }

const b64url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
const form = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

async function load(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  return raw ? JSON.parse(raw) : null;
}
export const isSignedIn = async () => (await load()) !== null;

async function token(clientId: string, params: Record<string, string>, oldRefresh?: string): Promise<Session> {
  const res = await fetch(`${BASE}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form({ client_id: clientId, resource: BASE, ...params }),
  });
  if (oldRefresh && (res.status === 400 || res.status === 401)) throw new SignedOut();
  if (!res.ok) throw new Error(`Inloggen bij Boya mislukt (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const t = await res.json();
  const session = { clientId, accessToken: t.access_token, refreshToken: t.refresh_token ?? oldRefresh, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
  await SecureStore.setItemAsync(KEY, JSON.stringify(session));
  return session;
}

/** Meldt de app aan bij Boya en geeft het client-id met het toegestane terugkeeradres. */
async function register(port: number): Promise<{ clientId: string; redirect: string }> {
  let problem = '';
  for (const host of ['localhost', '127.0.0.1']) {
    const redirect = `http://${host}:${port}/callback`;
    const res = await fetch(`${BASE}/oauth2/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'OpnameMaatje', redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
        token_endpoint_auth_method: 'none', scope: SCOPE,
      }),
    });
    if (res.ok) return { clientId: (await res.json()).client_id, redirect };
    problem = `(${res.status}): ${(await res.text()).slice(0, 300)}`;
    if (res.status !== 400) break;
  }
  throw new Error(`Boya weigert de aanmelding van de app ${problem}`);
}

// Boya's Google-login loopt vast in Chrome op iOS. x-safari-https opent altijd Safari; lukt dat niet, dan de standaardbrowser.
const openSafari = (url: string) => Linking.openURL(`x-safari-${url}`).catch(() => Linking.openURL(url));

export const openBoyaLogin = () => openSafari('https://ai.boyaos.com/login');

let attempt = 0;

/** Opent Boya's toestemmingspagina in Safari en wacht op de terugkeer. Geeft false terug bij een nieuwe poging of na tien minuten. */
export async function signIn(): Promise<boolean> {
  const mine = ++attempt;
  try {
    const port = await Loopback.start(APP_URL);
    const { clientId, redirect } = await register(port);
    const verifier = random();
    const state = random();
    const challenge = b64url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
    if (mine !== attempt) return false;
    await openSafari(`${BASE}/oauth2/authorize?${form({
      response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: SCOPE,
      state, code_challenge: challenge, code_challenge_method: 'S256', resource: BASE,
    })}`);
    const until = Date.now() + 600_000;
    while (mine === attempt && Date.now() < until) {
      const query = await Loopback.received();
      if (query && mine === attempt) {
        await token(clientId, { grant_type: 'authorization_code', code: callbackCode(`?${query}`, state), redirect_uri: redirect, code_verifier: verifier });
        return true;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return false;
  } finally {
    if (mine === attempt) Loopback.stop().catch(() => {});
  }
}

export async function signOut() {
  const s = await load();
  await SecureStore.deleteItemAsync(KEY);
  if (s) {
    await fetch(`${BASE}/oauth2/revoke`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: s.clientId, token: s.refreshToken ?? s.accessToken }),
    }).catch(() => {});
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** iOS verbreekt verbindingen als de app naar de achtergrond gaat; wacht dan tot de app terug is. */
async function whenActive() {
  while (AppState.currentState !== 'active') await pause(300);
}

/** Alleen voor leesverzoeken: die kunnen zonder gevolgen opnieuw. */
async function fetchAgain(url: string, init: RequestInit): Promise<Response> {
  for (let tries = 1; ; tries++) {
    await whenActive();
    try { return await fetch(url, init); } catch {
      if (tries === 3) throw new Error('Geen verbinding met Boya. Controleer je internet en probeer het opnieuw.');
      await pause(1000 * tries);
    }
  }
}

/** Een verbinding per synchronisatie; vernieuwt het token zelf. */
export class BoyaClient {
  private id = 0;
  private sessionId: string | null = null;
  private ready = false;
  private endpoint = `${BASE}/mcp`;

  private async post(message: object, force = false): Promise<Response> {
    let s = await load();
    if (!s) throw new SignedOut();
    if (force || s.expiresAt < Date.now() + 60_000) {
      if (!s.refreshToken) { await SecureStore.deleteItemAsync(KEY); throw new SignedOut(); }
      try {
        s = await token(s.clientId, { grant_type: 'refresh_token', refresh_token: s.refreshToken }, s.refreshToken);
      } catch (e) {
        if (e instanceof SignedOut) await SecureStore.deleteItemAsync(KEY);
        throw e;
      }
    }
    const res = await fetchAgain(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${s.accessToken}`, 'MCP-Protocol-Version': '2025-06-18',
        ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
    });
    if (res.status === 401 && !force) return this.post(message, true);
    if (res.status === 401) throw new SignedOut();
    // Boya's eigen documentatie noemt beide adressen.
    if (res.status === 404 && !this.ready && this.endpoint !== BASE) { this.endpoint = BASE; return this.post(message, force); }
    if (!res.ok) throw new Error(`Boya is niet bereikbaar (${res.status})`);
    return res;
  }

  private async request(method: string, params: object) {
    const id = ++this.id;
    const res = await this.post({ id, method, params });
    this.sessionId = res.headers.get('mcp-session-id') ?? this.sessionId;
    return parseRpc(await res.text(), id);
  }

  async call(name: string, args: object = {}): Promise<any> {
    if (!this.ready) {
      await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'OpnameMaatje', version: '1.0.0' } });
      await this.post({ method: 'notifications/initialized' });
      this.ready = true;
    }
    return toolPayload(await this.request('tools/call', { name, arguments: args }));
  }
}

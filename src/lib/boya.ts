// Boya OS via de officiele, alleen-lezen MCP-server (OAuth 2.0 + PKCE).
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { callbackCode, parseRpc, toolPayload } from './pure';

const BASE = 'https://mcp.boyaos.com';
const REDIRECT = 'nl.readvanes.opnamemaatje:/oauth';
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
  if (res.status === 400 || res.status === 401) throw new SignedOut();
  if (!res.ok) throw new Error(`Inloggen bij Boya mislukt (${res.status})`);
  const t = await res.json();
  const session = { clientId, accessToken: t.access_token, refreshToken: t.refresh_token ?? oldRefresh, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
  await SecureStore.setItemAsync(KEY, JSON.stringify(session));
  return session;
}

/** Geeft false terug als de gebruiker het inlogscherm sluit. */
export async function signIn(): Promise<boolean> {
  const reg = await fetch(`${BASE}/oauth2/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'OpnameMaatje', redirect_uris: [REDIRECT], application_type: 'native',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none', scope: SCOPE,
    }),
  });
  if (!reg.ok) throw new Error(`Boya weigert de aanmelding van de app (${reg.status}): ${(await reg.text()).slice(0, 200)}`);
  const clientId: string = (await reg.json()).client_id;
  const verifier = random();
  const state = random();
  const challenge = b64url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
  const url = `${BASE}/oauth2/authorize?${form({
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: SCOPE,
    state, code_challenge: challenge, code_challenge_method: 'S256', resource: BASE,
  })}`;
  const result = await WebBrowser.openAuthSessionAsync(url, REDIRECT);
  if (result.type !== 'success') return false;
  await token(clientId, { grant_type: 'authorization_code', code: callbackCode(result.url, state), redirect_uri: REDIRECT, code_verifier: verifier });
  return true;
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

/** Een verbinding per synchronisatie; vernieuwt het token zelf. */
export class BoyaClient {
  private id = 0;
  private sessionId: string | null = null;
  private ready = false;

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
    const res = await fetch(`${BASE}/mcp`, {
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

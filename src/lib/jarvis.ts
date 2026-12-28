import * as SecureStore from 'expo-secure-store';
import type { Recording } from './library';
import { jarvisBody, jarvisSignature, pairCode } from './pure';

export type JarvisSettings = { url: string; token: string };
export const jarvisDefaults: JarvisSettings = { url: 'https://jarvis.readvanes.nl', token: '' };

export async function loadJarvis(): Promise<JarvisSettings> {
  const raw = await SecureStore.getItemAsync('jarvis.settings');
  return raw ? { ...jarvisDefaults, ...JSON.parse(raw) } : jarvisDefaults;
}
const save = (s: JarvisSettings) => SecureStore.setItemAsync('jarvis.settings', JSON.stringify(s));

async function call(s: JarvisSettings, method: string, path: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${s.url}/brain/recordings${path}`, {
      method,
      headers: { ...(s.token && { Authorization: `Bearer ${s.token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch { throw new Error('Jarvis is niet bereikbaar. Controleer je internet en of je server aanstaat.'); }
  if (res.ok) return res.json();
  if (res.status === 401) throw new Error('Jarvis herkent deze app niet meer. Koppel opnieuw bij Instellingen.');
  if (res.status === 403) throw new Error('Deze koppelcode klopt niet of is verlopen.');
  if (res.status === 404 || res.status === 405) throw new Error('Jarvis kent de koppeling nog niet. Draai eerst het installatiescript op je server.');
  if (res.status === 413) throw new Error('Deze opname is te lang voor Jarvis.');
  if (res.status === 429) throw new Error('Te veel pogingen. Wacht een minuut.');
  throw new Error(`Jarvis gaf een fout (${res.status})`);
}

export async function pairJarvis(url: string, code: string): Promise<JarvisSettings> {
  const clean = url.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^/\s]+/.test(clean)) throw new Error('Het adres van Jarvis moet met https:// beginnen.');
  const { token } = await call({ url: clean, token: '' }, 'POST', '/pair', { code: pairCode(code) });
  const s = { url: clean, token };
  await save(s);
  return s;
}
export async function unpairJarvis(s: JarvisSettings): Promise<JarvisSettings> {
  const next = { ...s, token: '' };
  await save(next);
  return next;
}

/** Stuurt tekst en analyse (geen audio) en geeft het kenmerk van deze versie terug. */
export async function sendToJarvis(s: JarvisSettings, r: Recording): Promise<string> {
  await call(s, 'PUT', `/${encodeURIComponent(r.id)}`, jarvisBody(r));
  return jarvisSignature(r);
}
export const removeFromJarvis = (s: JarvisSettings, id: string) => call(s, 'DELETE', `/${encodeURIComponent(id)}`);
export const jarvisIds = async (s: JarvisSettings) => new Set<string>((await call(s, 'GET', '')).items.map((x: any) => x.id));

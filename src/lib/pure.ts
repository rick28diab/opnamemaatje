// Pure hulpfuncties zonder native modules, zodat ze in Node te testen zijn.
/** Een taak of afspraak die de AI voorstelt; `state` is leeg zolang je nog niet hebt gekozen. */
export type Proposal = { title: string; date?: string; time?: string; asked?: boolean; state?: 'saved' | 'skipped' };
export type Analysis = { summary: string; tasks: Proposal[]; events: Proposal[]; notes: string[] };

/** Haalt het JSON-RPC-antwoord met dit id uit een gewone JSON-body of een SSE-stream. */
export function parseRpc(body: string, id: number): any {
  const candidates: any[] = [];
  const text = body.trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsed = JSON.parse(text);
    candidates.push(...(Array.isArray(parsed) ? parsed : [parsed]));
  } else {
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) { try { candidates.push(JSON.parse(data)); } catch { /* geen JSON-event */ } }
    }
  }
  const msg = candidates.find((m) => m?.id === id);
  if (!msg) throw new Error('Onverwacht antwoord van Boya');
  if (msg.error) throw new Error(msg.error.message ?? 'Boya gaf een fout');
  return msg.result;
}

/** Zet het resultaat van een MCP-tool om naar een object. */
export function toolPayload(result: any): any {
  const text = (result?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
  if (result?.isError) throw new Error(text || 'Boya gaf een fout');
  if (result?.structuredContent) return result.structuredContent;
  return JSON.parse(text);
}

/** Herkent het echte audioformaat aan de eerste bytes; Boya levert .JYZ zonder type. */
export function audioExtension(b: Uint8Array): string | null {
  const s = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (s(0, 4) === 'OggS') return 'ogg';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return 'wav';
  if (s(0, 4) === 'fLaC') return 'flac';
  if (s(4, 8) === 'ftyp') return 'm4a';
  if (s(0, 3) === 'ID3') return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  return null;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

function proposals(v: unknown): Proposal[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x: any) => {
    const o = typeof x === 'string' ? { title: x } : x;
    if (typeof o?.title !== 'string' || !o.title.trim()) return [];
    // `when` is de vorm van oudere analyses en eigen servers.
    const when = `${o.date ?? ''} ${o.time ?? ''} ${o.when ?? ''}`;
    const date = when.match(/\b\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/)?.[0];
    const time = when.match(/(?:^|[\sT])((?:[01]\d|2[0-3]):[0-5]\d)/)?.[1];
    const state = o.state === 'saved' || o.state === 'skipped' ? o.state : undefined;
    return [{ title: o.title.trim(), ...(date && { date }), ...(date && time && { time }), ...(o.asked === true && { asked: true }), ...(state && { state }) }];
  });
}

export const normalise = (o: any): Analysis => ({
  summary: String(o.summary ?? ''), tasks: proposals(o.tasks), events: proposals(o.events), notes: strings(o.notes),
});

/** Leest de JSON-analyse van de AI, ook als er tekst of een codeblok omheen staat. */
export function parseAnalysis(raw: string): Analysis {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('De AI gaf geen bruikbaar antwoord');
  const o = JSON.parse(raw.slice(start, end + 1));
  if (typeof o.summary !== 'string') throw new Error('De AI gaf geen samenvatting');
  return normalise(o);
}

/** Lokale datum en tijd van een voorstel, of null zonder datum. */
export function proposalDate(p: Proposal): Date | null {
  if (!p.date) return null;
  const [y, m, d] = p.date.split('-').map(Number);
  const [h, min] = (p.time ?? '09:00').split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}

/** Alleen wat je in de opname zelf vroeg gaat zonder tik door, en een afspraak alleen met een datum vanaf vandaag. */
export function mayAutoSave(kind: 'tasks' | 'events', p: Proposal, now = new Date()): boolean {
  if (!p.asked || p.state) return false;
  const d = proposalDate(p);
  if (!d) return kind === 'tasks';
  return d >= new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// Dollars per miljoen tokens, van platform.claude.com (28-12-2026). Haiku is duurder boven 100.000 tokens invoer.
export const models = {
  'claude-haiku-5-5': { label: 'Haiku (goedkoopst)', price: (input: number) => (input > 100_000 ? [0.5, 2.5] : [0.1, 0.5]) },
  'claude-sonnet-5-6': { label: 'Sonnet (beter)', price: () => [2, 10] },
} as const;
export type Model = keyof typeof models;

export function cost(model: Model, input: number, output: number): number {
  const [i, o] = models[model].price(input);
  return (input * i + output * o) / 1e6;
}
export type Spend = { at: string; usd: number };
/** Uitgaven in de maand van `now`, in lokale tijd. */
export const spentInMonth = (log: Spend[], now = new Date()) =>
  log.filter((x) => { const d = new Date(x.at); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); })
    .reduce((sum, x) => sum + x.usd, 0);

/** Controleert de OAuth-callback en geeft de code terug. */
export function callbackCode(url: string, state: string): string {
  const q: Record<string, string> = {};
  for (const part of (url.split('?')[1] ?? '').split('#')[0].split('&')) {
    const i = part.indexOf('=');
    if (i > 0) q[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
  }
  if (q.state !== state) throw new Error('Inloggen afgebroken: de controlecode klopt niet');
  if (q.error) throw new Error(q.error_description || q.error);
  if (!q.code) throw new Error('Boya gaf geen inlogcode terug');
  return q.code;
}

/** Boya zet Chinese kaderregels en sprekerlabels om de tekst; die halen we weg. */
export const cleanTranscript = (t: string) =>
  t.split('\n').filter((l) => !/^\u3010.*\u3011$/.test(l.trim())).join('\n').replace(/^\u8bf4\u8bdd\u4eba(?:Speaker\s*)?(.*?)\uff1a/gm, 'Spreker $1: ').trim();

/** Boya plakt +08:00 achter de lokale opnametijd; zonder dat achtervoegsel klopt de klok. */
export const localTime = (t: string) => t.replace(/(Z|[+-]\d\d:\d\d)$/, '');

type ForJarvis = { title: string; recordedAt: string; durationSec: number; transcript?: string; analysis?: Analysis };
/** Wat Jarvis van een opname krijgt: tekst en analyse, geen audio. */
export function jarvisBody(r: ForJarvis) {
  const a = r.analysis;
  const planned = (label: string, p: Proposal) => `${label}: ${p.title}${p.date ? ` (${p.date}${p.time ? ` ${p.time}` : ''})` : ''}`;
  return {
    title: r.title, recorded_at: r.recordedAt, duration_sec: r.durationSec, transcript: r.transcript ?? '', summary: a?.summary ?? '',
    points: a ? [...a.tasks.map((p) => planned('Taak', p)), ...a.events.map((p) => planned('Afspraak', p)), ...a.notes] : [],
  };
}
/** Kort kenmerk om te zien of de opname is veranderd sinds hij naar Jarvis ging. */
export function jarvisSignature(r: ForJarvis): string {
  const s = JSON.stringify(jarvisBody(r));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return `${s.length}-${h.toString(36)}`;
}
export function pairCode(raw: string): string {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 8) throw new Error('Een koppelcode heeft 8 tekens.');
  return c;
}

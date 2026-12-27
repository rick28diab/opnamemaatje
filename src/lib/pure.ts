// Pure hulpfuncties zonder native modules, zodat ze in Node te testen zijn.
export type Analysis = { summary: string; tasks: string[]; events: { title: string; when: string }[]; notes: string[] };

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

/** Leest de JSON-analyse van de AI, ook als er tekst of een codeblok omheen staat. */
export function parseAnalysis(raw: string): Analysis {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('De AI gaf geen bruikbaar antwoord');
  const o = JSON.parse(raw.slice(start, end + 1));
  if (typeof o.summary !== 'string') throw new Error('De AI gaf geen samenvatting');
  return {
    summary: o.summary,
    tasks: strings(o.tasks),
    events: (Array.isArray(o.events) ? o.events : []).filter((e: any) => typeof e?.title === 'string').map((e: any) => ({ title: e.title, when: String(e.when ?? '') })),
    notes: strings(o.notes),
  };
}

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

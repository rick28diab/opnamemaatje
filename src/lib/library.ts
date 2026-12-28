import { Directory, File, Paths } from 'expo-file-system';
import { BoyaClient } from './boya';
import { audioExtension, cleanTranscript, localTime, normalise, type Analysis, type Spend } from './pure';

export type Recording = {
  id: string; title: string; recordedAt: string; durationSec: number;
  audio?: string; playable?: boolean; transcript?: string; textBy?: 'iphone' | 'boya'; boyaSummary?: string; analysis?: Analysis;
  /** Kenmerk van de versie die Jarvis heeft; ontbreekt als Jarvis de opname niet kent. */
  jarvis?: string;
};

const root = new Directory(Paths.document, 'opnames');
const index = new File(root, 'index.json');

export async function loadLibrary(): Promise<Recording[]> {
  root.create({ idempotent: true, intermediates: true });
  const items: Recording[] = index.exists ? JSON.parse(await index.text()) : [];
  for (const r of items) {
    // Bestanden van voor versie 1.1: lege tekst telt als nog niet uitgeschreven.
    if (!r.textBy) { if (r.transcript) r.textBy = 'boya'; else delete r.transcript; }
    if (r.analysis) r.analysis = normalise(r.analysis);
  }
  return items;
}

const spendFile = new File(Paths.document, 'kosten.json');
export const loadSpend = async (): Promise<Spend[]> => (spendFile.exists ? JSON.parse(await spendFile.text()) : []);
export const saveSpend = async (log: Spend[]) => { await spendFile.write(JSON.stringify(log)); };
export async function saveLibrary(items: Recording[]) {
  // Eerst naar een tijdelijk bestand: een afgebroken schrijfactie mag de lijst niet beschadigen.
  const tmp = new File(root, 'index.tmp');
  await tmp.write(JSON.stringify(items));
  await tmp.move(index, { overwrite: true });
}
export const audioFile = (r: Recording) => (r.audio ? new File(root, r.audio) : null);

export function deleteAll() {
  if (root.exists) root.delete();
  root.create({ idempotent: true, intermediates: true });
}

async function downloadAudio(client: BoyaClient, id: string) {
  const { audioUrl } = await client.call('get_recording', { recording_id: id, include_audio_url: true });
  if (!audioUrl) return {};
  const name = id.replace(/[^\w-]/g, '_');
  const file = await File.downloadFileAsync(audioUrl, new File(root, `${name}.jyz`), { idempotent: true });
  const handle = file.open();
  const ext = audioExtension(await handle.readBytes(16));
  handle.close();
  if (!ext) return { audio: `${name}.jyz`, playable: false };
  await file.move(new File(root, `${name}.${ext}`), { overwrite: true });
  return { audio: `${name}.${ext}`, playable: true };
}

async function transcript(client: BoyaClient, id: string): Promise<string> {
  const parts: string[] = [];
  for (let offset = 0; ; offset += 50) {
    const page = await client.call('get_transcript', { recording_id: id, include_speakers: true, offset, limit: 50 });
    if (page.content) parts.push(cleanTranscript(page.content));
    if (!page.hasMore) return parts.join('\n');
  }
}

export type SyncResult = { items: Recording[]; added: string[]; failed: number; empty?: string };

export async function sync(current: Recording[], useBoyaText: boolean, onProgress: (items: Recording[], text: string) => void): Promise<SyncResult> {
  const client = new BoyaClient();
  const remote: any[] = [];
  for (let page = 1; ; page++) {
    const r = await client.call('list_recordings', { page, page_size: 100 });
    if (!Array.isArray(r?.recordings)) throw new Error(`Onverwacht antwoord van Boya: ${JSON.stringify(r).slice(0, 200)}`);
    remote.push(...r.recordings);
    if (!r.recordings.length || remote.length >= r.total) break;
  }
  if (!remote.length) {
    // Leg uit waarom er niets is: een ander account heeft ook geen recorder.
    const d = await client.call('list_devices');
    const names = (d?.devices ?? []).map((x: any) => x.deviceName).filter(Boolean).join(', ');
    return {
      items: current, added: [], failed: 0,
      empty: names
        ? `Dit Boya-account heeft een recorder (${names}), maar Boya's cloud geeft 0 opnames. Open de Boya OS-app en controleer of de opnames naar de cloud zijn gestuurd.`
        : 'Dit Boya-account heeft geen recorder en geen opnames. Waarschijnlijk is dit een ander account dan in je Boya OS-app. Log in op dezelfde manier als daar (e-mail, Apple of Google).',
    };
  }
  const byId = new Map(current.map((r) => [r.id, r]));
  const added = remote.filter((r) => !byId.has(r.recordingId)).map((r) => r.recordingId as string);
  let failed = 0;
  const sorted = () => [...byId.values()].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  for (const [i, r] of remote.entries()) {
    const item: Recording = { ...byId.get(r.recordingId), id: r.recordingId, title: r.title, recordedAt: localTime(r.recordedAt), durationSec: r.durationSec ?? 0 };
    byId.set(item.id, item);
    onProgress(sorted(), `Opname ${i + 1} van ${remote.length}`);
    try {
      if (!item.audio || !audioFile(item)?.exists) Object.assign(item, await downloadAudio(client, item.id));
      if (useBoyaText && r.hasTranscript && !item.transcript) {
        item.transcript = await transcript(client, item.id);
        item.textBy = 'boya';
      }
      if (useBoyaText && r.hasSummary && !item.boyaSummary) {
        const s = await client.call('get_summary', { recording_id: item.id });
        item.boyaSummary = [s.summaryText, s.mainText].filter((t) => typeof t === 'string' && t.trim()).join('\n\n') || undefined;
      }
    } catch (e) {
      if ((e as Error).name === 'SignedOut') throw e;
      failed++;
    }
    await saveLibrary(sorted());
  }
  return { items: sorted(), added, failed };
}

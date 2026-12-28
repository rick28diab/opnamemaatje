import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Sharing from 'expo-sharing';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { isSignedIn, openBoyaLogin, signIn, signOut } from './src/lib/boya';
import Transcriber from './modules/transcriber';
import { saveEvent, saveTask } from './src/lib/capture';
import { jarvisDefaults, jarvisIds, loadJarvis, pairJarvis, removeFromJarvis, sendToJarvis, unpairJarvis, type JarvisSettings } from './src/lib/jarvis';
import { jarvisSignature, mayAutoSave, models, proposalDate, spentInMonth, type Model, type Proposal, type Spend } from './src/lib/pure';
import { audioFile, deleteAll, loadLibrary, loadSpend, saveLibrary, saveSpend, sync, type Recording } from './src/lib/library';
import { aiReady, analyse, defaults, loadAi, saveAi, type AiSettings } from './src/lib/ai';

const light = { bg: '#F4F5F2', card: '#FFFFFF', text: '#18211D', dim: '#5C6862', accent: '#0B6B4F', on: '#FFFFFF', line: '#DDE2DE' };
const dark: typeof light = { bg: '#101412', card: '#1B211E', text: '#EEF2EF', dim: '#A0ACA6', accent: '#5CCBA3', on: '#0C1511', line: '#2E3632' };
const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const money = (usd: number) => `$${usd.toFixed(usd > 0 && usd < 0.1 ? 3 : 2).replace('.', ',')}`;
const when = (p: Proposal) => {
  const d = proposalDate(p);
  return d ? d.toLocaleString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', ...(p.time && { hour: '2-digit', minute: '2-digit' }) }) : '';
};
const line = (p: Proposal) => `• ${p.title}${p.date ? `, ${when(p)}` : ''}${p.state === 'saved' ? ' (vastgelegd)' : ''}`;
type Kind = 'tasks' | 'events';
const openProposals = (items: Recording[]) => items.flatMap((r) => (['tasks', 'events'] as Kind[]).flatMap((kind) =>
  (r.analysis?.[kind] ?? []).flatMap((p, index) => (p.state ? [] : [{ r, kind, index, p }]))));
type Open = ReturnType<typeof openProposals>[number];

const date = (d: string) => new Date(d).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function Button({ label, onPress, busy, quiet }: { label: string; onPress: () => void; busy?: boolean; quiet?: boolean }) {
  const c = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={busy} onPress={onPress}
      style={({ pressed }) => [st.button, { backgroundColor: quiet ? 'transparent' : c.accent, borderColor: quiet ? c.line : c.accent, opacity: pressed || busy ? 0.6 : 1 }]}>
      {busy ? <ActivityIndicator color={quiet ? c.accent : c.on} /> : <Text style={[st.buttonText, { color: quiet ? c.accent : c.on }]}>{label}</Text>}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const c = useTheme();
  return <View style={[st.card, { backgroundColor: c.card }]}><Text style={[st.h2, { color: c.text }]}>{title}</Text>{children}</View>;
}

function Player({ uri }: { uri: string }) {
  const c = useTheme();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const toggle = async () => {
    if (status.playing) return player.pause();
    if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration - 0.1)) await player.seekTo(0);
    player.play();
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.dim, fontVariant: ['tabular-nums'] }}>{clock(status.currentTime)} / {clock(status.duration || 0)}</Text>
      <Button label={status.playing ? 'Pauzeren' : 'Afspelen'} onPress={() => toggle().catch((e) => Alert.alert('Afspelen lukt niet', message(e)))} />
    </View>
  );
}

function ProposalCard({ o, onDone }: { o: Open; onDone: (o: Open, p: Proposal) => void }) {
  const c = useTheme();
  const [title, setTitle] = useState(o.p.title);
  const [busy, setBusy] = useState(false);
  const save = async (where: 'agenda' | 'herinneringen') => {
    const p = { ...o.p, title: title.trim() || o.p.title };
    setBusy(true);
    try {
      if (where === 'herinneringen') await saveTask(p, o.r.title);
      else if (!(await saveEvent(p, o.r.title))) return;
      onDone(o, { ...p, state: 'saved' });
    } catch (e) { Alert.alert('Vastleggen mislukt', message(e)); } finally { setBusy(false); }
  };
  return (
    <View style={[st.card, { backgroundColor: c.card }]}>
      <Text style={{ color: c.dim }}>{o.kind === 'tasks' ? 'Taak' : 'Afspraak'} uit {o.r.title}</Text>
      <TextInput accessibilityLabel="Titel" multiline value={title} onChangeText={setTitle} style={[st.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }]} />
      <Text style={{ color: c.text }}>{when(o.p) || ('Geen datum genoemd. Voor je agenda kies je die in het volgende scherm.')}</Text>
      <Button busy={busy} label="In mijn agenda zetten" onPress={() => save('agenda')} />
      {o.kind === 'tasks' && <Button quiet busy={busy} label="In Herinneringen zetten" onPress={() => save('herinneringen')} />}
      <Button quiet label="Overslaan" onPress={() => onDone(o, { ...o.p, state: 'skipped' })} />
    </View>
  );
}

function Proposals({ list, onDone, onClose }: { list: Open[]; onDone: (o: Open, p: Proposal) => void; onClose: () => void }) {
  const c = useTheme();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}><Text style={[st.link, { color: c.accent }]}>{list.length ? 'Later' : 'Klaar'}</Text></Pressable>
        <Text style={[st.h1, { color: c.text }]}>{list.length ? 'Zal ik dit vastleggen?' : 'Alles is doorgenomen'}</Text>
        {list.map((o) => <ProposalCard key={`${o.r.id}-${o.kind}-${o.index}`} o={o} onDone={onDone} />)}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Detail({ item, ai, jarvis, onJarvis, onClose, onAnalyse, onTranscribe }: { item: Recording; ai: AiSettings; jarvis: boolean; onJarvis: (r: Recording, send: boolean) => Promise<void>; onClose: () => void; onAnalyse: (r: Recording) => Promise<void>; onTranscribe: (r: Recording) => Promise<void> }) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [sending, setSending] = useState(false);
  const file = audioFile(item);
  const a = item.analysis;
  const body = [st.body, { color: c.text }];
  const run = async () => {
    if (!aiReady(ai)) return Alert.alert('AI nog niet ingesteld', 'Vul bij Instellingen je Claude API-sleutel of eigen AI-server in.');
    setBusy(true);
    try { await onAnalyse(item); } catch (e) { Alert.alert('Analyse mislukt', message(e)); } finally { setBusy(false); }
  };
  const share = async (send: boolean) => {
    if (!jarvis) return Alert.alert('Jarvis nog niet gekoppeld', 'Vul bij Instellingen de koppelcode van je server in.');
    setSending(true);
    try { await onJarvis(item, send); } catch (e) { Alert.alert(send ? 'Versturen mislukt' : 'Verwijderen mislukt', message(e)); } finally { setSending(false); }
  };
  const changed = item.jarvis !== undefined && item.jarvis !== jarvisSignature(item);
  const write = async () => {
    setWriting(true);
    try { await onTranscribe(item); } catch (e) { Alert.alert('Uitschrijven mislukt', message(e)); } finally { setWriting(false); }
  };
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={st.page}>
      <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}><Text style={[st.link, { color: c.accent }]}>Sluiten</Text></Pressable>
      <Text style={[st.h1, { color: c.text }]}>{item.title}</Text>
      <Text style={{ color: c.dim }}>{date(item.recordedAt)} · {clock(item.durationSec)}</Text>
      <Section title="Audio">
        {file && item.playable ? <Player uri={file.uri} /> : <Text style={body}>{file ? 'De iPhone herkent dit audioformaat niet. Je kunt het bestand wel delen.' : 'De audio is nog niet gedownload.'}</Text>}
        {file && <Button quiet label="Audio delen of bewaren" onPress={() => Sharing.shareAsync(file.uri).catch((e) => Alert.alert('Delen lukt niet', message(e)))} />}
      </Section>
      <Section title="Jouw AI">
        {a && <>
          <Text selectable style={body}>{a.summary}</Text>
          {a.tasks.length > 0 && <Text selectable style={body}>{'Taken\n' + a.tasks.map(line).join('\n')}</Text>}
          {a.events.length > 0 && <Text selectable style={body}>{'Agenda\n' + a.events.map(line).join('\n')}</Text>}
          {a.notes.length > 0 && <Text selectable style={body}>{'Notities\n' + a.notes.map((n) => `• ${n}`).join('\n')}</Text>}
        </>}
        {item.transcript ? <Button busy={busy} quiet={!!a} label={a ? 'Opnieuw analyseren' : 'Analyseren'} onPress={run} /> : <Text style={body}>Analyseren kan zodra er tekst is.</Text>}
      </Section>
      <Section title="Jarvis">
        <Text style={body}>{!item.transcript ? 'Versturen kan zodra er tekst is.' : item.jarvis === undefined ? 'Jarvis kent deze opname nog niet. Alleen de tekst en de analyse gaan mee, geen audio.' : changed ? 'Jarvis heeft een oudere versie van deze opname.' : 'Jarvis kent deze opname. Je kunt hem er vragen over stellen.'}</Text>
        {!!item.transcript && (item.jarvis === undefined || changed) && <Button busy={sending} label={changed ? 'Bijwerken in Jarvis' : 'Naar Jarvis'} onPress={() => share(true)} />}
        {item.jarvis !== undefined && <Button quiet busy={sending} label="Uit Jarvis verwijderen" onPress={() => share(false)} />}
      </Section>
      {ai.text === 'boya' && item.boyaSummary && <Section title="Samenvatting van Boya"><Text selectable style={body}>{item.boyaSummary}</Text></Section>}
      <Section title="Tekst">
        <Text selectable style={body}>{item.transcript || (item.textBy ? 'Er is geen spraak herkend.' : 'Deze opname is nog niet uitgeschreven.')}</Text>
        {item.textBy && <Text style={{ color: c.dim }}>{item.textBy === 'iphone' ? 'Uitgeschreven op deze iPhone, gratis.' : 'Uitgeschreven door Boya.'}</Text>}
        {file && item.playable && <Button quiet busy={writing} label={item.textBy ? 'Opnieuw uitschrijven op deze iPhone' : 'Uitschrijven op deze iPhone'} onPress={write} />}
      </Section>
    </ScrollView>
  );
}

function JarvisSection({ jarvis, onChange }: { jarvis: JarvisSettings; onChange: (s: JarvisSettings) => void }) {
  const c = useTheme();
  const [url, setUrl] = useState(jarvis.url);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const props = { autoCorrect: false, placeholderTextColor: c.dim, style: [st.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }] } as const;
  const run = async (fn: () => Promise<JarvisSettings>) => {
    setBusy(true);
    try { onChange(await fn()); setCode(''); } catch (e) { Alert.alert('Koppelen mislukt', message(e)); } finally { setBusy(false); }
  };
  return (
    <Section title="Jarvis">
      {jarvis.token ? <>
        <Text style={[st.body, { color: c.text }]}>Gekoppeld met {jarvis.url.replace('https://', '')}. Je kiest per opname of die naar Jarvis gaat.</Text>
        <Button quiet busy={busy} label="Ontkoppelen" onPress={() => run(() => unpairJarvis(jarvis))} />
      </> : <>
        <Text style={[st.body, { color: c.text }]}>Vul de koppelcode in die het installatiescript op je server laat zien.</Text>
        <TextInput {...props} accessibilityLabel="Adres van Jarvis" autoCapitalize="none" keyboardType="url" value={url} onChangeText={setUrl} />
        <TextInput {...props} accessibilityLabel="Koppelcode" autoCapitalize="characters" placeholder="Koppelcode, bijvoorbeeld ABCD-2345" value={code} onChangeText={setCode} />
        <Button busy={busy} label="Koppelen" onPress={() => run(() => pairJarvis(url, code))} />
      </>}
      <Text style={{ color: c.dim }}>Opslaan en zoeken gebeurt op je eigen server. Stel je Jarvis een vraag, dan gaan de passende stukjes tekst mee naar de AI-dienst die Jarvis gebruikt.</Text>
    </Section>
  );
}

function Settings({ ai, spent, jarvis, onJarvis, onSave, onClose, onSignOut, onWipe }: { ai: AiSettings; spent: number; jarvis: JarvisSettings; onJarvis: (s: JarvisSettings) => void; onSave: (s: AiSettings) => Promise<void>; onClose: () => void; onSignOut: () => void; onWipe: () => void }) {
  const c = useTheme();
  const [s, setS] = useState(ai);
  const [limit, setLimit] = useState(String(ai.budget).replace('.', ','));
  const set = (p: Partial<AiSettings>) => setS({ ...s, ...p });
  const field = [st.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }];
  const props = { autoCapitalize: 'none', autoCorrect: false, placeholderTextColor: c.dim, style: field } as const;
  const save = async () => {
    if (s.mode === 'server' && !s.url.startsWith('https://')) return Alert.alert('Controleer het adres', 'Het serveradres moet met https:// beginnen.');
    const budget = Number(limit.replace(',', '.'));
    if (!limit.trim() || !Number.isFinite(budget) || budget < 0) return Alert.alert('Controleer de maandlimiet', 'Vul een bedrag in dollars in, bijvoorbeeld 2.');
    try { await onSave({ ...s, budget }); onClose(); } catch (e) { Alert.alert('Opslaan mislukt', message(e)); }
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}><Text style={[st.link, { color: c.accent }]}>Annuleren</Text></Pressable>
        <Text style={[st.h1, { color: c.text }]}>Instellingen</Text>
        <Section title="Kosten">
          <Text style={[st.body, { color: c.text }]}>Deze maand {money(spent)} uitgegeven aan analyses met Claude, berekend uit de gebruikte tokens. Uitschrijven op je iPhone is gratis.</Text>
          <Text style={{ color: c.dim }}>Maandlimiet in dollars. Daarna analyseert de app niets meer tot de volgende maand.</Text>
          <TextInput {...props} accessibilityLabel="Maandlimiet in dollars" keyboardType="decimal-pad" value={limit} onChangeText={setLimit} />
        </Section>
        <Section title="Tekst maken">
          <Button quiet={s.text !== 'iphone'} label="Op deze iPhone, gratis" onPress={() => set({ text: 'iphone' })} />
          <Button quiet={s.text !== 'boya'} label="Tekst van Boya gebruiken" onPress={() => set({ text: 'boya' })} />
        </Section>
        <Section title="Jouw AI">
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button quiet={s.mode !== 'claude'} label="Claude" onPress={() => s.mode !== 'claude' && set({ mode: 'claude', secret: '' })} /></View>
            <View style={{ flex: 1 }}><Button quiet={s.mode !== 'server'} label="Eigen server" onPress={() => s.mode !== 'server' && set({ mode: 'server', secret: '' })} /></View>
          </View>
          {s.mode === 'server' && <TextInput {...props} accessibilityLabel="Serveradres" keyboardType="url" placeholder="https://jouwserver.nl/analyse" value={s.url} onChangeText={(url) => set({ url: url.trim() })} />}
          <TextInput {...props} accessibilityLabel="Sleutel" secureTextEntry placeholder={s.mode === 'claude' ? 'Claude API-sleutel' : 'Toegangssleutel (als je server die vraagt)'} value={s.secret} onChangeText={(v) => set({ secret: v.trim() })} />
          {s.mode === 'claude' && (Object.keys(models) as Model[]).map((m) => <Button key={m} quiet={s.model !== m} label={models[m].label} onPress={() => set({ model: m })} />)}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[st.body, { color: c.text, flex: 1 }]}>Nieuwe opnames meteen analyseren</Text>
            <Switch accessibilityLabel="Nieuwe opnames meteen analyseren" value={s.auto} onValueChange={(auto) => set({ auto })} trackColor={{ true: c.accent }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[st.body, { color: c.text, flex: 1 }]}>Meteen vastleggen als ik er in de opname om vraag</Text>
            <Switch accessibilityLabel="Meteen vastleggen als ik er in de opname om vraag" value={s.onRequest} onValueChange={(onRequest) => set({ onRequest })} trackColor={{ true: c.accent }} />
          </View>
          <Text style={{ color: c.dim }}>Bij een analyse gaat de tekst van de opname naar {s.mode === 'claude' ? 'Anthropic' : 'jouw server'}. De sleutel staat in de sleutelhanger van deze iPhone.</Text>
        </Section>
        <Button label="Opslaan" onPress={save} />
        <JarvisSection jarvis={jarvis} onChange={onJarvis} />
        <Section title="Boya en opslag">
          <Button quiet label="Uitloggen bij Boya" onPress={onSignOut} />
          <Button quiet label="Opnames van deze iPhone wissen" onPress={onWipe} />
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Main() {
  const c = useTheme();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [items, setItems] = useState<Recording[]>([]);
  const [ai, setAi] = useState(defaults);
  const [progress, setProgress] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [empty, setEmpty] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [spend, setSpend] = useState<Spend[]>([]);
  const [asking, setAsking] = useState(false);
  const [jarvis, setJarvis] = useState(jarvisDefaults);
  const jarvisRef = useRef(jarvisDefaults);
  const spendRef = useRef<Spend[]>([]);
  const itemsRef = useRef<Recording[]>([]);
  const aiRef = useRef(defaults);
  const running = useRef(false);
  const last = useRef(0);

  const show = (next: Recording[]) => { itemsRef.current = next; setItems([...next]); };

  // Zoek steeds opnieuw op: de lijst kan intussen vernieuwd zijn.
  const change = useCallback(async (id: string, fn: (r: Recording) => void) => {
    const target = itemsRef.current.find((x) => x.id === id);
    if (!target) return;
    fn(target);
    show(itemsRef.current);
    await saveLibrary(itemsRef.current);
  }, []);

  const runAnalysis = useCallback(async (r: Recording) => {
    const s = aiRef.current;
    const first = !r.analysis;
    if (s.mode === 'claude' && spentInMonth(spendRef.current) >= s.budget) throw new Error(`Je maandlimiet van ${money(s.budget)} is bereikt. Je kunt die verhogen bij Instellingen.`);
    const analysis = await analyse(r, s, (usd) => {
      spendRef.current = [...spendRef.current, { at: new Date().toISOString(), usd }];
      setSpend(spendRef.current);
      saveSpend(spendRef.current).catch(() => {});
    });
    await change(r.id, (x) => {
      // Wat je al hebt vastgelegd of overgeslagen, wordt niet nog eens gevraagd.
      for (const kind of ['tasks', 'events'] as Kind[]) for (const p of analysis[kind]) p.state = x.analysis?.[kind].find((q) => q.title === p.title)?.state;
      x.analysis = analysis;
    });
    if (!first || !s.onRequest) return [];
    // Bij opnieuw analyseren nooit automatisch, anders kan iets dubbel in de agenda komen.
    const saved: string[] = [];
    for (const kind of ['tasks', 'events'] as Kind[]) for (const [i, p] of analysis[kind].entries()) {
      if (!mayAutoSave(kind, p)) continue;
      try {
        const where = kind === 'events' ? await saveEvent(p, r.title) : (await saveTask(p, r.title), 'Herinneringen');
        if (!where) continue;
        await change(r.id, (x) => { if (x.analysis) x.analysis[kind][i] = { ...p, state: 'saved' }; });
        saved.push(`${p.title}${p.date ? `, ${when(p)}` : ''} (${where})`);
      } catch { /* blijft als voorstel staan, daar zie je de reden */ }
    }
    return saved;
  }, [change]);

  const runTranscribe = useCallback(async (r: Recording) => {
    const file = audioFile(r);
    if (!file) throw new Error('De audio is nog niet gedownload');
    const text = await Transcriber.transcribe(file.uri, 'nl-NL');
    await change(r.id, (x) => { x.transcript = text; x.textBy = 'iphone'; });
  }, [change]);

  const analyseAndAsk = async (r: Recording) => {
    const saved = await runAnalysis(r);
    const ask = () => { if (openProposals(itemsRef.current.filter((x) => x.id === r.id)).length) { setOpenId(null); setTimeout(() => setAsking(true), 600); } };
    // Een melding en een nieuw scherm tegelijk gaat mis op iOS, dus pas verder na OK.
    if (saved.length) Alert.alert('Vastgelegd zoals je vroeg', saved.join('\n'), [{ text: 'OK', onPress: ask }]);
    else ask();
  };
  const decide = (o: Open, p: Proposal) => {
    change(o.r.id, (x) => { if (x.analysis) x.analysis[o.kind][o.index] = p; }).catch((e) => Alert.alert('Opslaan mislukt', message(e)));
  };

  const linkJarvis = (s: JarvisSettings) => { jarvisRef.current = s; setJarvis(s); };
  const toJarvis = async (r: Recording, send: boolean) => {
    const signature = send ? await sendToJarvis(jarvisRef.current, r) : (await removeFromJarvis(jarvisRef.current, r.id), undefined);
    await change(r.id, (x) => { x.jarvis = signature; });
  };
  // Na wissen of opnieuw installeren weet alleen Jarvis nog welke opnames hij heeft.
  const checkJarvis = useCallback(async () => {
    if (!jarvisRef.current.token) return;
    const known = await jarvisIds(jarvisRef.current);
    for (const r of itemsRef.current) if (known.has(r.id) !== (r.jarvis !== undefined)) await change(r.id, (x) => { x.jarvis = known.has(r.id) ? '' : undefined; });
  }, [change]);

  const refresh = useCallback(async () => {
    if (running.current || !(await isSignedIn())) return;
    running.current = true;
    setNotice(null);
    setProgress('Verbinden met Boya');
    try {
      const result = await sync(itemsRef.current, aiRef.current.text === 'boya', (list, text) => { show(list); setProgress(text); });
      show(result.items);
      setEmpty(result.empty ?? null);
      last.current = Date.now();
      checkJarvis().catch(() => {});
      const fresh = new Set(result.added);
      const problems = new Set<string>();
      if (aiRef.current.text === 'iphone') {
        for (const r of itemsRef.current.filter((x) => x.playable && !x.textBy)) {
          setProgress(`Uitschrijven: ${r.title}`);
          try { await runTranscribe(r); fresh.add(r.id); } catch (e) { problems.add(`Uitschrijven mislukt: ${message(e)}`); }
        }
      }
      let asked = 0;
      const saved: string[] = [];
      if (aiRef.current.auto && aiReady(aiRef.current)) {
        for (const r of itemsRef.current.filter((x) => x.transcript && !x.analysis && fresh.has(x.id))) {
          setProgress(`Analyseren: ${r.title}`);
          try { saved.push(...await runAnalysis(r)); asked += openProposals(itemsRef.current.filter((x) => x.id === r.id)).length; } catch (e) { problems.add(`Analyse mislukt: ${message(e)}`); }
        }
      }
      if (result.failed) problems.add(`${result.failed} opname(s) zijn niet volledig opgehaald. Trek omlaag om het opnieuw te proberen.`);
      if (saved.length) problems.add(`Vastgelegd zoals je vroeg: ${saved.join('; ')}`);
      if (problems.size) setNotice([...problems].join('\n'));
      if (asked) { setOpenId(null); setSettings(false); setTimeout(() => setAsking(true), 600); }
    } catch (e) {
      if (e instanceof Error && e.name === 'SignedOut') setSignedIn(await isSignedIn());
      setNotice(message(e));
    } finally {
      running.current = false;
      setProgress(null);
    }
  }, [checkJarvis, runAnalysis, runTranscribe]);

  useEffect(() => {
    (async () => {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      try {
        const [lib, a, log, j] = await Promise.all([loadLibrary(), loadAi(), loadSpend(), loadJarvis()]);
        jarvisRef.current = j; setJarvis(j);
        spendRef.current = log; setSpend(log);
        aiRef.current = a; setAi(a); show(lib);
      } catch (e) { setNotice(message(e)); }
      setSignedIn(await isSignedIn());
      refresh();
    })();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active' && last.current && Date.now() - last.current > 60_000) refresh(); });
    return () => sub.remove();
  }, [refresh]);

  const login = async () => {
    setWaiting(true);
    try {
      if (await signIn()) { setWaiting(false); setSwitching(false); setSignedIn(true); setEmpty(null); refresh(); }
    } catch (e) { setWaiting(false); Alert.alert('Koppelen mislukt', message(e)); }
  };
  const ifIdle = (fn: () => void) => (running.current ? Alert.alert('Even wachten', 'De opnames worden nog opgehaald.') : fn());
  const open = items.find((r) => r.id === openId);
  const todo = openProposals(items);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <StatusBar style="auto" />
      <View style={st.header}>
        <Text style={[st.h1, { color: c.text, flex: 1 }]}>Opnames</Text>
        <Pressable accessibilityRole="button" onPress={() => setSettings(true)} hitSlop={12}><Text style={[st.link, { color: c.accent }]}>Instellingen</Text></Pressable>
      </View>
      {progress && <Text style={[st.status, { color: c.dim }]}>{progress}</Text>}
      {notice && <Text style={[st.status, { color: c.text }]}>{notice}</Text>}
      {(signedIn === false || switching) && (
        <View style={{ padding: 16, gap: 12 }}>
          <Text style={[st.body, { color: c.text }]}>Koppel je Boya OS-account. Dat gaat in twee stappen via Safari. De app kan bij Boya alleen lezen.</Text>
          <Text style={[st.body, { color: c.text }]}>Log eerst in op dezelfde manier als in de Boya OS-app, bijvoorbeeld met Google. Zie je daarna je opnames in Safari, kom dan hier terug.</Text>
          <Button label="1. Inloggen bij Boya in Safari" onPress={() => openBoyaLogin().catch((e) => Alert.alert('Safari openen lukt niet', message(e)))} />
          <Text style={[st.body, { color: c.text }]}>Geef daarna toestemming aan OpnameMaatje.</Text>
          <Button label="2. OpnameMaatje koppelen" onPress={login} />
          {waiting && <Text style={[st.body, { color: c.dim }]}>Wachten op Boya. Zag je in Safari dat localhost niet opent? Tik dan nog een keer op stap 2 en geef binnen een halve minuut toestemming.</Text>}
          {switching && <Button quiet label="Annuleren" onPress={() => setSwitching(false)} />}
        </View>
      )}
      {todo.length > 0 && <View style={{ paddingHorizontal: 16, paddingTop: 12 }}><Button label={todo.length === 1 ? '1 voorstel doornemen' : `${todo.length} voorstellen doornemen`} onPress={() => setAsking(true)} /></View>}
      <FlatList
        data={items} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 16, gap: 10 }}
        refreshControl={signedIn ? <RefreshControl refreshing={false} onRefresh={refresh} tintColor={c.accent} /> : undefined}
        ListEmptyComponent={signedIn && !switching && !progress ? (
          <View style={{ gap: 12 }}>
            <Text style={[st.body, { color: c.text }]}>{empty ?? (notice ? 'De opnames konden niet worden opgehaald. De reden staat hierboven.' : 'Nog geen opnames.')}</Text>
            <Button label="Opnieuw ophalen" onPress={refresh} />
            <Button quiet label="Met ander Boya-account inloggen" onPress={() => setSwitching(true)} />
          </View>
        ) : undefined}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => setOpenId(item.id)} style={({ pressed }) => [st.card, { backgroundColor: c.card, opacity: pressed ? 0.7 : 1 }]}>
            <Text numberOfLines={2} style={[st.h2, { color: c.text }]}>{item.title}</Text>
            <Text style={{ color: c.dim }}>{date(item.recordedAt)} · {clock(item.durationSec)}{item.analysis ? ' · geanalyseerd' : item.transcript ? ' · uitgeschreven' : ''}{item.jarvis !== undefined ? ' · in Jarvis' : ''}</Text>
          </Pressable>
        )} />
      <Modal visible={!!open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpenId(null)}>
        {open && <Detail item={open} ai={ai} jarvis={!!jarvis.token} onJarvis={toJarvis} onClose={() => setOpenId(null)} onAnalyse={analyseAndAsk} onTranscribe={runTranscribe} />}
      </Modal>
      <Modal visible={asking} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setAsking(false)}>
        {asking && <Proposals list={todo} onDone={decide} onClose={() => setAsking(false)} />}
      </Modal>
      <Modal visible={settings} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSettings(false)}>
        {settings && <Settings ai={ai} spent={spentInMonth(spend)} jarvis={jarvis} onJarvis={linkJarvis} onClose={() => setSettings(false)}
          onSave={async (s) => { await saveAi(s); aiRef.current = s; setAi(s); }}
          onSignOut={() => ifIdle(() => { signOut().catch(() => {}).finally(() => { setSignedIn(false); setSettings(false); }); })}
          onWipe={() => ifIdle(() => Alert.alert('Opnames wissen?', 'De audio, teksten en analyses verdwijnen van deze iPhone. Bij Boya en in Jarvis blijft alles staan.', [
            { text: 'Annuleren', style: 'cancel' },
            { text: 'Wissen', style: 'destructive', onPress: () => { try { deleteAll(); show([]); setSettings(false); } catch (e) { Alert.alert('Wissen mislukt', message(e)); } } },
          ]))} />}
      </Modal>
    </SafeAreaView>
  );
}

export default function App() { return <SafeAreaProvider><Main /></SafeAreaProvider>; }

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 },
  page: { padding: 16, paddingBottom: 48, gap: 14 },
  h1: { fontSize: 28, fontWeight: '700' },
  h2: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 23 },
  link: { fontSize: 17, fontWeight: '500' },
  status: { paddingHorizontal: 16, paddingTop: 6, fontSize: 15 },
  card: { borderRadius: 14, padding: 16, gap: 10 },
  button: { minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 17, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16 },
});

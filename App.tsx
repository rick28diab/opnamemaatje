import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Sharing from 'expo-sharing';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { isSignedIn, openBoyaLogin, signIn, signOut } from './src/lib/boya';
import { audioFile, deleteAll, loadLibrary, saveLibrary, sync, type Recording } from './src/lib/library';
import { aiReady, analyse, defaults, loadAi, saveAi, type AiSettings } from './src/lib/ai';

const light = { bg: '#F4F5F2', card: '#FFFFFF', text: '#18211D', dim: '#5C6862', accent: '#0B6B4F', on: '#FFFFFF', line: '#DDE2DE' };
const dark: typeof light = { bg: '#101412', card: '#1B211E', text: '#EEF2EF', dim: '#A0ACA6', accent: '#5CCBA3', on: '#0C1511', line: '#2E3632' };
const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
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

function Detail({ item, ai, onClose, onAnalyse }: { item: Recording; ai: AiSettings; onClose: () => void; onAnalyse: (r: Recording) => Promise<void> }) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const file = audioFile(item);
  const a = item.analysis;
  const body = [st.body, { color: c.text }];
  const run = async () => {
    if (!aiReady(ai)) return Alert.alert('AI nog niet ingesteld', 'Vul bij Instellingen je Claude API-sleutel of eigen AI-server in.');
    setBusy(true);
    try { await onAnalyse(item); } catch (e) { Alert.alert('Analyse mislukt', message(e)); } finally { setBusy(false); }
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
          {a.tasks.length > 0 && <Text selectable style={body}>{'Taken\n' + a.tasks.map((t) => `• ${t}`).join('\n')}</Text>}
          {a.events.length > 0 && <Text selectable style={body}>{'Agenda\n' + a.events.map((e) => `• ${e.title}${e.when ? `, ${e.when}` : ''}`).join('\n')}</Text>}
          {a.notes.length > 0 && <Text selectable style={body}>{'Notities\n' + a.notes.map((n) => `• ${n}`).join('\n')}</Text>}
        </>}
        {item.transcript ? <Button busy={busy} quiet={!!a} label={a ? 'Opnieuw analyseren' : 'Analyseren'} onPress={run} /> : <Text style={body}>Analyseren kan zodra er tekst is.</Text>}
      </Section>
      {item.boyaSummary && <Section title="Samenvatting van Boya"><Text selectable style={body}>{item.boyaSummary}</Text></Section>}
      <Section title="Tekst"><Text selectable style={body}>{item.transcript || 'Boya heeft voor deze opname nog geen tekst.'}</Text></Section>
    </ScrollView>
  );
}

function Settings({ ai, onSave, onClose, onSignOut, onWipe }: { ai: AiSettings; onSave: (s: AiSettings) => Promise<void>; onClose: () => void; onSignOut: () => void; onWipe: () => void }) {
  const c = useTheme();
  const [s, setS] = useState(ai);
  const set = (p: Partial<AiSettings>) => setS({ ...s, ...p });
  const field = [st.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }];
  const props = { autoCapitalize: 'none', autoCorrect: false, placeholderTextColor: c.dim, style: field } as const;
  const save = async () => {
    if (s.mode === 'server' && !s.url.startsWith('https://')) return Alert.alert('Controleer het adres', 'Het serveradres moet met https:// beginnen.');
    try { await onSave(s); onClose(); } catch (e) { Alert.alert('Opslaan mislukt', message(e)); }
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}><Text style={[st.link, { color: c.accent }]}>Annuleren</Text></Pressable>
        <Text style={[st.h1, { color: c.text }]}>Instellingen</Text>
        <Section title="Jouw AI">
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button quiet={s.mode !== 'claude'} label="Claude" onPress={() => s.mode !== 'claude' && set({ mode: 'claude', secret: '' })} /></View>
            <View style={{ flex: 1 }}><Button quiet={s.mode !== 'server'} label="Eigen server" onPress={() => s.mode !== 'server' && set({ mode: 'server', secret: '' })} /></View>
          </View>
          {s.mode === 'server' && <TextInput {...props} accessibilityLabel="Serveradres" keyboardType="url" placeholder="https://jouwserver.nl/analyse" value={s.url} onChangeText={(url) => set({ url: url.trim() })} />}
          <TextInput {...props} accessibilityLabel="Sleutel" secureTextEntry placeholder={s.mode === 'claude' ? 'Claude API-sleutel' : 'Toegangssleutel (als je server die vraagt)'} value={s.secret} onChangeText={(v) => set({ secret: v.trim() })} />
          {s.mode === 'claude' && <TextInput {...props} accessibilityLabel="Model" placeholder={defaults.model} value={s.model} onChangeText={(model) => set({ model: model.trim() })} />}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[st.body, { color: c.text, flex: 1 }]}>Nieuwe opnames meteen analyseren</Text>
            <Switch accessibilityLabel="Nieuwe opnames meteen analyseren" value={s.auto} onValueChange={(auto) => set({ auto })} trackColor={{ true: c.accent }} />
          </View>
          <Text style={{ color: c.dim }}>Bij een analyse gaat de tekst van de opname naar {s.mode === 'claude' ? 'Anthropic' : 'jouw server'}. De sleutel staat in de sleutelhanger van deze iPhone.</Text>
          <Button label="Opslaan" onPress={save} />
        </Section>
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
  const itemsRef = useRef<Recording[]>([]);
  const aiRef = useRef(defaults);
  const running = useRef(false);
  const last = useRef(0);

  const show = (next: Recording[]) => { itemsRef.current = next; setItems([...next]); };

  const runAnalysis = useCallback(async (r: Recording) => {
    const analysis = await analyse(r, aiRef.current);
    // Zoek opnieuw op: de lijst kan tijdens de analyse vernieuwd zijn.
    const target = itemsRef.current.find((x) => x.id === r.id);
    if (!target) return;
    target.analysis = analysis;
    show(itemsRef.current);
    await saveLibrary(itemsRef.current);
  }, []);

  const refresh = useCallback(async () => {
    if (running.current || !(await isSignedIn())) return;
    running.current = true;
    setNotice(null);
    setProgress('Verbinden met Boya');
    try {
      const result = await sync(itemsRef.current, (list, text) => { show(list); setProgress(text); });
      show(result.items);
      setEmpty(result.empty ?? null);
      last.current = Date.now();
      let failed = 0;
      if (aiRef.current.auto && aiReady(aiRef.current)) {
        for (const r of result.items.filter((x) => x.transcript && !x.analysis && result.added.includes(x.id))) {
          setProgress(`Analyseren: ${r.title}`);
          await runAnalysis(r).catch(() => { failed++; });
        }
      }
      if (result.failed) setNotice(`${result.failed} opname(s) zijn niet volledig opgehaald. Trek omlaag om het opnieuw te proberen.`);
      else if (failed) setNotice(`${failed} analyse(s) zijn mislukt. Open de opname om het opnieuw te proberen.`);
    } catch (e) {
      if (e instanceof Error && e.name === 'SignedOut') setSignedIn(await isSignedIn());
      setNotice(message(e));
    } finally {
      running.current = false;
      setProgress(null);
    }
  }, [runAnalysis]);

  useEffect(() => {
    (async () => {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      try {
        const [lib, a] = await Promise.all([loadLibrary(), loadAi()]);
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
            <Text style={{ color: c.dim }}>{date(item.recordedAt)} · {clock(item.durationSec)}{item.analysis ? ' · geanalyseerd' : ''}</Text>
          </Pressable>
        )} />
      <Modal visible={!!open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpenId(null)}>
        {open && <Detail item={open} ai={ai} onClose={() => setOpenId(null)} onAnalyse={runAnalysis} />}
      </Modal>
      <Modal visible={settings} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSettings(false)}>
        {settings && <Settings ai={ai} onClose={() => setSettings(false)}
          onSave={async (s) => { await saveAi(s); aiRef.current = s; setAi(s); }}
          onSignOut={() => ifIdle(() => { signOut().catch(() => {}).finally(() => { setSignedIn(false); setSettings(false); }); })}
          onWipe={() => ifIdle(() => Alert.alert('Opnames wissen?', 'De audio, teksten en analyses verdwijnen van deze iPhone. Bij Boya blijft alles staan.', [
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

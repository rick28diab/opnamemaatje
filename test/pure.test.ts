import test from 'node:test';
import assert from 'node:assert/strict';
import { audioExtension, callbackCode, cleanTranscript, cost, jarvisBody, jarvisSignature, localTime, mayAutoSave, pairCode, proposalDate, spentInMonth, parseAnalysis, parseRpc, toolPayload } from '../src/lib/pure.ts';
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

test('leest JSON en SSE', () => {
  assert.deepEqual(parseRpc('{"jsonrpc":"2.0","id":2,"result":{"a":1}}', 2), { a: 1 });
  const sse = 'event: message\ndata: {"method":"x"}\n\nevent: message\r\ndata: {"id":3,"result":{"b":2}}\n\n';
  assert.deepEqual(parseRpc(sse, 3), { b: 2 });
  assert.throws(() => parseRpc('{"id":1,"error":{"message":"stuk"}}', 1), /stuk/);
});
test('toolresultaat', () => {
  assert.deepEqual(toolPayload({ content: [{ type: 'text', text: '{"total":2}' }] }), { total: 2 });
  assert.throws(() => toolPayload({ isError: true, content: [{ type: 'text', text: 'RESOURCE_NOT_FOUND' }] }), /NOT_FOUND/);
});
test('audioformaten', () => {
  assert.equal(audioExtension(bytes('OggS\0\0\0\0\0\0\0\0')), 'ogg');
  assert.equal(audioExtension(bytes('RIFF1234WAVE')), 'wav');
  assert.equal(audioExtension(Uint8Array.of(0xff, 0xfb, 0x90, 0)), 'mp3');
  assert.equal(audioExtension(Uint8Array.of(0xff, 0xf1, 0x50, 0)), 'aac');
  assert.equal(audioExtension(bytes('JYZ?00000000')), null);
});
test('Boya-tekst en tijd', () => {
  assert.equal(cleanTranscript('【以下为录音转写原文】\n说话人Speaker 1：Hallo.\n说话人Speaker 2：Dag.\n【转写原文结束】'), 'Spreker 1: Hallo.\nSpreker 2: Dag.');
  assert.equal(localTime('2026-12-25T21:13:59+08:00'), '2026-12-25T21:13:59');
});
test('analyse', () => {
  const a = parseAnalysis('```json\n{"summary":"s","tasks":["a",3,{"title":"b","date":"2026-12-29","time":"10:00"}],"events":[{"title":"t","when":"2026-12-30 14:30"},{"title":"u","when":"ooit"}]}\n```');
  assert.deepEqual(a, { summary: 's', tasks: [{ title: 'a' }, { title: 'b', date: '2026-12-29', time: '10:00' }], events: [{ title: 't', date: '2026-12-30', time: '14:30' }, { title: 'u' }], notes: [] });
  assert.throws(() => parseAnalysis('sorry'));
  assert.equal(proposalDate(a.tasks[0]), null);
  assert.equal(proposalDate(a.tasks[1])!.getHours(), 10);
});
test('kosten', () => {
  assert.equal(cost('claude-sonnet-5-6', 15_000, 2_000), 0.05);
  assert.equal(cost('claude-haiku-5-5', 10_000, 2_000), 0.002);
  assert.equal(cost('claude-haiku-5-5', 200_000, 0), 0.1);
  const log = [{ at: '2026-12-01T10:00:00', usd: 1 }, { at: '2026-11-30T10:00:00', usd: 5 }, { at: '2026-12-28T10:00:00', usd: 0.5 }];
  assert.equal(spentInMonth(log, new Date(2026, 11, 28)), 1.5);
});
test('OAuth-callback', () => {
  assert.equal(callbackCode('x:/oauth?code=a%2Bb&state=q', 'q'), 'a+b');
  assert.throws(() => callbackCode('x:/oauth?code=a&state=z', 'q'), /controlecode/);
  assert.throws(() => callbackCode('x:/oauth?error=access_denied&state=q', 'q'), /access_denied/);
});
test('alleen op verzoek zelf vastleggen', () => {
  const now = new Date(2026, 11, 28, 20);
  assert.equal(mayAutoSave('events', { title: 'a', date: '2026-12-28', asked: true }, now), true);
  assert.equal(mayAutoSave('events', { title: 'a', date: '2026-12-27', asked: true }, now), false);
  assert.equal(mayAutoSave('events', { title: 'a', asked: true }, now), false);
  assert.equal(mayAutoSave('tasks', { title: 'a', asked: true }, now), true);
  assert.equal(mayAutoSave('events', { title: 'a', date: '2026-12-29' }, now), false);
  assert.equal(mayAutoSave('events', { title: 'a', date: '2026-12-29', asked: true, state: 'skipped' }, now), false);
  assert.equal(parseAnalysis('{"summary":"s","tasks":[{"title":"x","asked":true},{"title":"y","asked":"ja"}]}').tasks.filter((t) => t.asked).length, 1);
});
test('Jarvis', () => {
  const r = { title: 'T', recordedAt: '2026-12-27T10:00:00', durationSec: 60, transcript: 'Hallo', analysis: { summary: 's', tasks: [{ title: 'Bellen', date: '2026-12-29', time: '10:00' }], events: [{ title: 'Tandarts' }], notes: ['n'] } };
  assert.deepEqual(jarvisBody(r).points, ['Taak: Bellen (2026-12-29 10:00)', 'Afspraak: Tandarts', 'n']);
  assert.equal(jarvisSignature(r), jarvisSignature(structuredClone(r)));
  assert.notEqual(jarvisSignature(r), jarvisSignature({ ...r, transcript: 'Hallo!' }));
  assert.equal(pairCode(' abcd-2345 '), 'ABCD2345');
  assert.throws(() => pairCode('abc'));
});

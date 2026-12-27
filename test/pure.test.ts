import test from 'node:test';
import assert from 'node:assert/strict';
import { audioExtension, callbackCode, cleanTranscript, localTime, parseAnalysis, parseRpc, toolPayload } from '../src/lib/pure.ts';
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
  const a = parseAnalysis('```json\n{"summary":"s","tasks":["a",3],"events":[{"title":"t"}]}\n```');
  assert.deepEqual(a, { summary: 's', tasks: ['a'], events: [{ title: 't', when: '' }], notes: [] });
  assert.throws(() => parseAnalysis('sorry'));
});
test('OAuth-callback', () => {
  assert.equal(callbackCode('x:/oauth?code=a%2Bb&state=q', 'q'), 'a+b');
  assert.throws(() => callbackCode('x:/oauth?code=a&state=z', 'q'), /controlecode/);
  assert.throws(() => callbackCode('x:/oauth?error=access_denied&state=q', 'q'), /access_denied/);
});

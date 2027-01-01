import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {usdOfSpoken, usdToSpeak} from '../src/models.ts';
import {checksOf, worst} from '../src/my-voice.ts';
import {ff} from '../src/server/ffmpeg.ts';
import {openWav} from '../src/server/loudness.ts';
import {printRead, printVoice} from '../src/server/view.ts';
import {fakeVoices, speech, VOICE_KEYS, type VoiceAct} from './fake-voice.ts';
import {ready, type Ready} from './ready.ts';
import {hasVoiceModel} from '../src/server/voice.ts';
import {removeFolder, startApp} from './start-app.ts';

/** 내 목소리: 녹음 넣기와 검사, 회사에 만들고 지우기, 그 목소리로 더빙하기. 회사는 가짜이고 소리는 지어낸 파형이다. 사람의 목소리를 쓰지 않는다 */
const PORT = 24439, fake = await fakeVoices(), QWEN = {maker: 'qwen', model: 'qwen-audio-3.1-tts-flash'}, ELEVEN = {maker: 'elevenlabs', model: 'eleven_v4'}, YES = {heard: true, agreed: true};
let r: Ready, app: Ready['app'], id = '';
const call = async (method: string, at: string, body?: unknown, pay?: string) => app.call(method, at, body, pay ? {'x-pay': pay} : {});
const ok = async (method: string, at: string, body?: unknown, pay?: string) => { const x = await call(method, at, body, pay); assert.ok(x.status < 300, `${method} ${at} ${x.status} ${JSON.stringify(x.body.error)}`); return x.body; };
const add = async (bytes: Buffer, query: object = {}) => { const res = await fetch(`${app.url}/api/my-voices?${new URLSearchParams({name: '시험 목소리', owner: 'self', source: 'file', script: 'free', agreed: '1', ...query})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(bytes)}); return {status: res.status, body: (await res.json()) as any}; };
const mine = async (v: string) => (await ok('GET', '/my-voices')).voices.find((x: any) => x.id === v);
const file = (v: string, name = 'voice.json') => path.join(app.data, 'voices', v, name);
const saved = (v: string) => JSON.parse(fs.readFileSync(file(v), 'utf8'));
const usage = () => { const f = path.join(app.data, 'usage.jsonl'); return fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => ['qwen', 'elevenlabs'].includes(l.tool)); };
const sent = (part: string) => fake.got.filter((g) => g.path.includes(part));
const get = () => ok('GET', `/projects/${id}`), done = async () => { for (;;) { const p = await get(); if (p.job?.state !== 'running') return p; await wait(50); } };
/** 금액을 보고 확인한 것처럼 두 번 보낸다 */
const pay = async (at: string, body?: unknown) => { const first = await call('POST', at, body); assert.equal(first.status, 402, JSON.stringify(first.body)); return {quote: first.body.error.quote, res: await call('POST', at, body, first.body.error.quote.id)}; };
const good = speech(66, {rate: 48000, loud: 0.36});
let v = '';

before(async () => {
  r = await ready(PORT, {lines: 4});
  id = r.base;
  fs.writeFileSync(path.join(r.dir, 'ai.json'), JSON.stringify(fake.hosts));
  await r.app.kill();
  app = await startApp(r.dir, PORT);
});
beforeEach(() => { fake.plan.length = 0; });
after(async () => { await app?.kill(); await fake.close(); if (r) removeFolder(r.dir); });

test('기본 목소리의 지문은 1.0과 같다. 내 목소리는 회사와 모델마다 다르다', () => {
  assert.equal(printRead('글', {speaker: 3, mine: null}), printVoice('글', 3));
  const m = {id: 'v00000001', maker: 'qwen', model: 'a', owner: 'self'} as const;
  assert.equal(new Set([printRead('글', {speaker: 3, mine: m}), printRead('글', {speaker: 3, mine: {...m, model: 'b'}}), printRead('글', {speaker: 3, mine: {...m, id: 'v00000002'}}), printVoice('글', 3)]).size, 4);
  assert.equal(printRead('글', {speaker: 3, mine: m}), printRead('글', {speaker: 5, mine: {...m, owner: 'allowed'}}), '읽은 소리를 바꾸지 않는 값은 넣지 않는다');
});

test('녹음을 검사한다: 길이, 크기, 찢어짐, 소음, 표본율. 다시 녹음할 까닭이 있으면 그렇다고 한다', async () => {
  const grade = async (bytes: Buffer) => { const x = await add(bytes); assert.equal(x.status, 200, JSON.stringify(x.body)); await ok('DELETE', `/my-voices/${x.body.id}`); return Object.fromEntries(checksOf(x.body).map((c) => [c.id, c.grade])); };
  const fine = await grade(good);
  assert.deepEqual(fine, {length: 'good', loud: 'good', peak: 'good', clips: 'good', noise: 'good', rate: 'good', script: 'none'}, '66초 가운데 쉰 시간을 빼도 45초가 넘는다');
  assert.equal((await grade(speech(80, {loud: 0.36}))).length, 'good');
  assert.equal((await grade(speech(6))).length, 'bad');
  assert.deepEqual([(await grade(speech(20, {loud: 0.02, noise: 0.00003}))).loud, (await grade(speech(20, {clip: 5}))).clips, (await grade(speech(20, {noise: 0.05}))).noise, (await grade(speech(20, {rate: 8000}))).rate], ['bad', 'bad', 'bad', 'bad']);
  const pace = (spoken: number) => checksOf({script: 'one', measured: {seconds: spoken, spoken, rate: 48000, lufs: -20, peak: -6, clips: 0, noise: 40}}).at(-1)!.grade;
  assert.deepEqual([pace(60), pace(12), pace(300)], ['good', 'ok', 'ok']);
  assert.equal(worst(checksOf({script: 'free', measured: {seconds: 70, spoken: 65, rate: 48000, lufs: -20, peak: -6, clips: 0, noise: 40}})), 'good');
});

test('휴대폰의 M4A와 MP3도 받고, 진짜 말소리는 다시 녹음하라고 하지 않는다', async (t) => {
  const from = path.join(r.dir, 'phone.wav');
  fs.writeFileSync(from, good);
  for (const [name, ...how] of [['a.m4a', '-c:a', 'aac', '-f', 'mp4'], ['a.mp3', '-c:a', 'libmp3lame']] as const) {
    const to = path.join(r.dir, name);
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', from, ...how, '-b:a', '128k', to]);
    const {status, body} = await add(fs.readFileSync(to));
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual([body.measured.rate, Math.round(body.measured.seconds), checksOf(body).some((c) => c.grade === 'bad')], [48000, 66, false], name);
    await ok('DELETE', `/my-voices/${body.id}`);
  }
  if (!hasVoiceModel()) return t.skip('음성 모델 없음');
  const read = Buffer.from(await (await fetch(`${app.url}/api/voices/0`)).arrayBuffer()), {body} = await add(read), bad = checksOf(body).filter((c) => c.grade === 'bad').map((c) => c.id);
  t.diagnostic(JSON.stringify(body.measured));
  assert.deepEqual(bad.filter((x) => x !== 'length'), [], '이 PC의 AI가 읽은 말소리');
  await ok('DELETE', `/my-voices/${body.id}`);
});

test('확인 없이, 소리가 아닌 파일로, 조용한 파일로는 저장하지 않는다. 반쪽도 남기지 않는다', async () => {
  assert.equal((await add(good, {agreed: '0'})).status, 400);
  assert.equal((await add(good, {name: ' '})).status, 400);
  assert.equal((await add(Buffer.from('그냥 글입니다. 소리가 아닙니다.'))).body.error.message, '사용할 수 없는 녹음 파일입니다');
  assert.equal((await add(good.subarray(0, 60))).body.error.code, 'bad_file');
  assert.equal((await add(speech(12, {loud: 0, noise: 0}))).body.error.message, '녹음에서 목소리를 찾지 못했습니다');
  assert.equal((await add(fs.readFileSync(path.join(import.meta.dirname, '../src/web/sample/clip-launch.mp4')))).status, 415);
  assert.deepEqual([(await ok('GET', '/my-voices')).voices, fs.readdirSync(path.join(app.data, 'voices'))], [[], []]);
});

test('여러 목소리를 저장하고, 이름을 바꾸고, 듣고, 지운다. 밖으로는 아무것도 나가지 않는다', async () => {
  const a = (await add(good, {name: '첫째'})).body, b = (await add(speech(20), {name: '둘째', owner: 'allowed', script: 'one', source: 'record'})).body;
  assert.deepEqual((await ok('GET', '/my-voices')).voices.map((x: any) => x.name).toSorted(), ['둘째', '첫째']);
  assert.equal((await ok('PATCH', `/my-voices/${b.id}`, {name: '바꾼 이름'})).name, '바꾼 이름');
  assert.deepEqual([saved(b.id).owner, typeof saved(b.id).agreed, saved(b.id).original], ['allowed', 'string', 'original.wav']);
  assert.ok(fs.readFileSync(file(a.id, 'original.wav')).equals(good), '올린 그대로 둔다');
  const sound = await fetch(`${app.url}/api/my-voices/${a.id}/sound`);
  assert.deepEqual([sound.status, sound.headers.get('content-type')], [200, 'audio/wav']);
  assert.equal((await ok('DELETE', `/my-voices/${b.id}`)).voice, null);
  assert.ok(!fs.existsSync(file(b.id)));
  assert.equal((await call('GET', '/my-voices/v0000000z/sound')).status, 404);
  assert.equal(fake.got.length, 0);
  v = a.id;
});

test('키는 요금 없이 확인하고, 틀린 키는 저장하지 않는다. 오류에 키가 새지 않는다', async () => {
  for (const name of ['qwen', 'elevenlabs'] as const) {
    const bad = await call('PUT', '/settings/keys', {name, key: 'sk-wrong-key-12345678'});
    assert.deepEqual([bad.status, JSON.stringify(bad.body).includes('sk-wrong')], [400, false]);
    await ok('PUT', '/settings/keys', {name, key: VOICE_KEYS[name]});
  }
  assert.deepEqual(fake.got.map((g) => g.body?.input?.action ?? g.path), ['list_voice', 'list_voice', '/v2/voices', '/v2/voices'], '목록만 묻는다');
  assert.equal((await ok('GET', '/settings')).ai.keys.qwen.tail, 'GGG7');
});

test('확인 둘이 없으면 녹음을 보내지 않는다. 다시 녹음할 것과 짧은 것도 보내지 않는다', async () => {
  fake.got.length = 0;
  for (const body of [QWEN, {...QWEN, heard: true}, {...QWEN, heard: false, agreed: true}]) assert.equal((await call('POST', `/my-voices/${v}/clones`, body)).status, 400);
  const bad = (await add(speech(20, {clip: 5}))).body.id, short = (await add(speech(20))).body.id;
  assert.match((await call('POST', `/my-voices/${bad}/clones`, {...QWEN, ...YES})).body.error.message, /찢어진 소리/);
  assert.match((await call('POST', `/my-voices/${short}/clones`, {...ELEVEN, ...YES})).body.error.message, /30초보다/);
  for (const x of [bad, short]) await ok('DELETE', `/my-voices/${x}`);
  assert.equal(fake.got.length, 0);
});

test('Qwen에 만든다: 20초까지만 잘라 보내고, 이름은 보내지 않고, 준비될 때까지 기다린다', async () => {
  fake.got.length = 0;
  fake.state.polls = 3;
  const made = await ok('POST', `/my-voices/${v}/clones`, {...QWEN, ...YES});
  assert.deepEqual([made.clones[0].state, made.clones[0].unsure, 'remote' in made.clones[0]], ['ready', false, false]);
  const [first] = fake.got, {input} = first!.body, wav = path.join(r.dir, 'sent.wav');
  assert.deepEqual([first!.body.model, input.action, input.target_model, input.prefix, input.language_hints], ['voice-enrollment', 'create_voice', QWEN.model, v, ['ko']]);
  assert.ok(!first!.raw.toString().includes('첫째'));
  fs.writeFileSync(wav, Buffer.from(input.audio.replace('data:audio/wav;base64,', ''), 'base64'));
  const w = openWav(wav), seconds = w.frames / w.rate, [all] = w.read(0, w.frames);
  w.close();
  assert.ok(seconds > 16 && seconds <= 20, `${seconds}초`);
  assert.ok(all.reduce((n, x) => Math.max(n, Math.abs(x)), 0) <= 0.71, '가장 큰 소리는 -3dB을 넘지 않는다');
  assert.deepEqual([fake.got.filter((g) => g.body.input.action === 'query_voice').length, saved(v).clones[0].remote.includes(v)], [4, true]);
  assert.equal((await call('POST', `/my-voices/${v}/clones`, {...QWEN, ...YES})).status, 409, '둘을 만들지 않는다');
});

test('ElevenLabs에 만든다: MP3를 보내고, 요금제가 안 되면 남기지 않고, 답을 못 받으면 모른다고 적고 나중에 찾는다', async () => {
  fake.plan.push('plan');
  let x = await call('POST', `/my-voices/${v}/clones`, {...ELEVEN, ...YES});
  assert.match(x.body.error.message, /요금제/);
  assert.equal((await mine(v)).clones.length, 1);
  fake.plan.push('dropAfter');
  x = await call('POST', `/my-voices/${v}/clones`, {...ELEVEN, ...YES});
  assert.match(x.body.error.next, /상태 확인/);
  assert.deepEqual([(await mine(v)).clones[1].unsure, saved(v).clones[1].remote], [true, null]);
  assert.equal((await call('POST', `/my-voices/${v}/try`, ELEVEN)).status, 409, '아직 쓰지 못한다');
  const found = await ok('POST', `/my-voices/${v}/clones/elevenlabs/check`);
  assert.deepEqual([found.found, found.voice.clones[1].state], [true, 'ready']);
  const raw = sent('/v1/voices/add')[1]!.raw.toString('latin1');
  assert.ok(raw.includes(v) && raw.includes('audio/mpeg') && !Buffer.from(raw, 'latin1').toString().includes('첫째'));
  // 그쪽에서 찾지 못하면 기록을 지울지 이용자가 정한 뒤에 다시 만든다
  const other = (await add(good)).body.id;
  fake.plan.push('drop');
  await call('POST', `/my-voices/${other}/clones`, {...ELEVEN, ...YES});
  assert.equal((await ok('POST', `/my-voices/${other}/clones/elevenlabs/check`)).found, false);
  assert.equal((await call('POST', `/my-voices/${other}/clones`, {...ELEVEN, ...YES})).status, 409);
  await ok('DELETE', `/my-voices/${other}/clones/elevenlabs?only=record`);
  // 본인 확인을 더 해야 하면 쓸 수 있다고 하지 않는다
  fake.state.verify = true;
  assert.equal((await ok('POST', `/my-voices/${other}/clones`, {...ELEVEN, ...YES})).clones[0].state, 'verify');
  fake.state.verify = false;
  assert.equal((await ok('POST', `/my-voices/${other}/clones/elevenlabs/check`)).voice.clones[0].state, 'ready');
  await ok('DELETE', `/my-voices/${other}`);
  assert.deepEqual([...fake.state.eleven.values()], [v]);
});

test('한 문장 읽기도 금액을 확인해야 하고, 쓴 양이 남는다', async () => {
  const {quote, res} = await pay(`/my-voices/${v}/try`, QWEN);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(quote.items[0].amount, /^음성 1문장/);
  assert.deepEqual(Object.keys((await mine(v)).tried), [QWEN.model]);
  assert.equal((await fetch(`${app.url}/api/my-voices/${v}/try/qwen/${QWEN.model}`)).status, 200);
  assert.equal(usage().at(-1).est_usd, usdOfSpoken(40, 100));
});

test('내 목소리로 더빙한다: 금액 확인 전에는 보내지 않고, 문장마다 저장하고, 장면 길이가 따라온다', async () => {
  const before = await get();
  assert.equal(before.view.dubbed, true, '기본 음성으로 만든 것은 그대로다');
  const {lufs: was} = await ok('GET', `/projects/${id}/loudness`);
  await ok('PATCH', `/projects/${id}`, {voice: {...before.project.voice, mine: {id: v, ...QWEN, owner: 'self'}}});
  let p = await get();
  assert.ok(p.view.lines.every((l: any) => l.voice === 'stale'));
  assert.notEqual(p.view.film.from, null);
  fake.got.length = 0;
  const first = await call('POST', `/projects/${id}/job`, {kind: 'dub'});
  assert.equal(first.status, 402);
  const texts = p.script.lines.map((l: any) => l.text), chars = texts.join('').length;
  assert.deepEqual([first.body.error.quote.items.length, first.body.error.quote.usd], [1, usdToSpeak(QWEN as any, chars)]);
  assert.equal(fake.got.length, 0, '보내지 않았다');
  assert.equal((await call('POST', `/projects/${id}/job`, {kind: 'dub'}, 'nope')).status, 402);
  // 셋째 문장에서 잔액이 떨어진다
  fake.plan.push(...(['minute', undefined, undefined, 'money'] as VoiceAct[]));
  await ok('POST', `/projects/${id}/job`, {kind: 'dub'}, (await call('POST', `/projects/${id}/job`, {kind: 'dub'})).body.error.quote.id);
  p = await done();
  assert.equal(p.job.state, 'limited');
  assert.match(p.job.error.message, /^3번 문장에서 멈췄습니다\. Qwen: 잔액/);
  assert.match(p.job.error.next, /요금은 나가지 않았습니다.*음성 2개는 저장/);
  assert.deepEqual(p.view.lines.map((l: any) => l.voice), ['ok', 'ok', 'stale', 'stale']);
  // 이어서 하면 남은 둘만 읽고, 값도 둘만 묻는다
  const n = sent('SpeechSynthesizer').length, {quote, res} = await pay(`/projects/${id}/job`, {kind: 'dub'});
  assert.equal(res.status, 202);
  assert.match(quote.items[0].amount, /^음성 2문장/);
  p = await done();
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual([p.view.dubbed, p.view.guess, sent('SpeechSynthesizer').length - n], [true, false, 2]);
  assert.deepEqual(sent('SpeechSynthesizer')[0]!.body.input.text, texts[0]);
  const long = p.voice.lines.reduce((s: number, l: any) => s + l.out.seconds, 0) + p.project.voice.gap * 3;
  assert.ok(Math.abs(p.view.total - long) < 1.5, `${p.view.total} ${long}`);
  assert.notEqual(p.view.film.from, before.view.film.from, '완성한 영상은 다시 만들어야 한다');
  const {lufs} = await ok('GET', `/projects/${id}/loudness`);
  assert.ok(Math.abs(lufs - was) > 1, `음악의 크기를 맞출 기준이 새 음성으로 바뀐다: ${was} ${lufs}`);
  assert.equal(usage().filter((l) => l.task === 'dub').length, 4);
  const month = await ok('GET', '/usage');
  assert.deepEqual([month.speakers[0].maker, month.speakers[0].calls, month.speakers[0].unknown, month.usd > 0], ['qwen', 5, 0, true]);
});

test('속도와 높낮이는 다시 읽지 않고 맞추고, 문장 하나만 다시 읽고, 발음을 고친 글로 읽는다', async () => {
  const {voice} = (await get()).project, n = sent('SpeechSynthesizer').length;
  await ok('PATCH', `/projects/${id}`, {voice: {...voice, speed: 1.1}});
  let p = await get();
  for (let i = 0; i < 100 && p.voice.lines.some((l: any) => l.out.file === l.takes.find((t: any) => t.id === l.take).file); i++) { await wait(50); p = await get(); }
  assert.equal(sent('SpeechSynthesizer').length, n);
  for (const l of p.voice.lines) assert.ok(Math.abs(l.out.seconds - l.takes.find((t: any) => t.id === l.take).seconds / 1.1) < 0.06);
  const line = p.script.lines[1].id, lines = p.script.lines.map(({by: _, kind: __, ...l}: any) => (l.id === line ? {...l, read_as: '이렇게 소리 내어 읽습니다'} : l));
  await ok('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines});
  assert.equal((await pay(`/projects/${id}/lines/${line}/take`)).res.status, 200);
  assert.equal(sent('SpeechSynthesizer').at(-1)!.body.input.text, '이렇게 소리 내어 읽습니다');
  p = await get();
  assert.deepEqual([p.view.dubbed, sent('SpeechSynthesizer').length], [true, n + 1]);
  await ok('PATCH', `/projects/${id}`, {voice: {...voice, speed: 1}});
});

test('실패마다 요금이 나갔는지 다르게 알리고, 다른 회사나 기본 목소리로 넘기지 않는다', async () => {
  const line = (await get()).script.lines[0].id, at = `/projects/${id}/lines/${line}/take`;
  const cases: [VoiceAct, RegExp, RegExp, number | null | undefined][] = [
    ['drop', /연결이 끊겼습니다/, /나갔을 수 있습니다/, undefined], ['busy', /서버에 문제/, /나갔을 수 있습니다/, undefined], ['key', /API 키가 올바르지/, /나가지 않았습니다/, null], ['refuse', /읽지 않겠다고/, /나가지 않았습니다/, null],
    ['lostFile', /쓸 수 없습니다/, /요금은 나갔습니다/, usdOfSpoken(40, 100)], ['notSound', /쓸 수 없습니다/, /요금은 나갔습니다/, usdOfSpoken(40, 100)], ['short', /쓸 수 없습니다/, /요금은 나갔습니다/, usdOfSpoken(40, 100)], ['elsewhere', /쓸 수 없습니다/, /요금은 나갔습니다/, usdOfSpoken(40, 100)], ['gone', /이 목소리가 없습니다/, /나가지 않았습니다/, null],
  ];
  for (const [act, message, next, usd] of cases) {
    const n = usage().length, asked = sent('SpeechSynthesizer').length, takes = JSON.stringify((await get()).voice);
    fake.plan.push(act);
    const {res} = await pay(at);
    assert.ok(res.status >= 400, act);
    assert.match(res.body.error.message, message, act);
    assert.match(res.body.error.next, next, act);
    assert.equal(sent('SpeechSynthesizer').length, asked + 1, `${act}: 저절로 다시 시키지 않는다`);
    assert.deepEqual([usage().length - n, usage().at(-1).est_usd], usd === null ? [0, usage().at(-1).est_usd] : [1, usd], act);
    assert.equal(JSON.stringify((await get()).voice), takes, `${act}: 앞의 음성은 그대로다`);
  }
  assert.equal(sent('text-to-speech').length, 0);
  // 그쪽에 없다는 답을 받은 목소리는 상태를 확인할 때까지 쓰지 않는다
  assert.equal((await mine(v)).clones[0].state, 'lost');
  assert.equal((await ok('POST', `/my-voices/${v}/clones/qwen/check`)).found, true);
  // 소리가 없는 음성은 문장을 고치라고 한다
  fake.plan.push('silent');
  assert.match((await pay(at)).res.body.error.message, /소리가 없는 음성이 나왔습니다/);
});

test('ElevenLabs의 두 모델로 읽는다. v2에는 언어를 보내지 않는다', async () => {
  const {voice} = (await get()).project, line = (await get()).script.lines[0].id;
  for (const model of ['eleven_v4', 'eleven_multilingual_v2']) {
    await ok('PATCH', `/projects/${id}`, {voice: {...voice, mine: {id: v, maker: 'elevenlabs', model, owner: 'self'}}});
    assert.equal((await pay(`/projects/${id}/lines/${line}/take`)).res.status, 200);
    const {body} = sent('text-to-speech').at(-1)!;
    assert.deepEqual([body.model_id, body.language_code], [model, model === 'eleven_v4' ? 'ko' : undefined]);
  }
  await ok('PATCH', `/projects/${id}`, {voice});
});

test('회사에서 지우지 못하면 이 PC의 것도 남기고 알린다. 이 PC에서만 지우면 남은 곳을 나중에 지울 수 있다', async () => {
  fake.plan.push('busy');
  const x = await call('DELETE', `/my-voices/${v}`);
  assert.match(x.body.error.message, /Qwen에서 목소리를 삭제하지 못했습니다/);
  assert.deepEqual([fs.existsSync(file(v, 'voice.wav')), (await mine(v)).clones.map((c: any) => c.maker), fake.state.eleven.size], [true, ['qwen'], 0], '지운 곳은 지운 것으로 남는다');
  const left = await ok('DELETE', `/my-voices/${v}?only=here`);
  assert.deepEqual([left.voice.here, left.voice.name, fs.readdirSync(path.dirname(file(v)))], [false, '첫째', ['voice.json']]);
  assert.equal((await ok('DELETE', `/my-voices/${v}/clones/qwen`)).voice, null);
  assert.deepEqual([fake.state.qwen.size, fs.existsSync(file(v))], [0, false]);
  // 지운 목소리로 만든 음성은 그대로 쓰고, 새로 읽으려면 다른 목소리를 고르라고 한다
  const p = await get();
  assert.equal(p.view.lines[1].voice, 'ok');
  assert.equal((await call('POST', `/projects/${id}/lines/${p.script.lines[0].id}/take`)).status, 404);
});

test('만드는 사이에 앱이 꺼져도 보낸 것을 잃지 않는다', async () => {
  const w = (await add(good)).body.id;
  fake.plan.push('hang');
  void call('POST', `/my-voices/${w}/clones`, {...QWEN, ...YES}).catch(() => {});
  for (let i = 0; i < 100 && !sent('customization').some((g) => g.body?.input?.prefix === w); i++) await wait(50);
  assert.equal((await mine(w)).clones[0].busy, true);
  assert.equal((await call('DELETE', `/my-voices/${w}`)).status, 409, '보내는 사이에는 지우지 않는다');
  await app.kill();
  app = await startApp(r.dir, PORT);
  assert.deepEqual([(await mine(w)).clones[0].unsure, (await mine(w)).clones[0].busy], [true, false]);
  // 답을 받지 못한 채 멈춘 요청이라 그쪽에는 만들어지지 않았다
  assert.match((await call('DELETE', `/my-voices/${w}`)).body.error.next, /찾지 못했습니다/);
  await ok('DELETE', `/my-voices/${w}/clones/qwen?only=record`);
  await ok('DELETE', `/my-voices/${w}`);
});

test('유료 글 AI를 쓰면 바뀐 대본을 다시 검토하는 값도 더빙 전에 묻는다', async () => {
  const settings = path.join(app.data, 'settings.json'), {project, script, view} = await get();
  await ok('PATCH', `/projects/${id}`, {voice: {...project.voice, mine: null}});
  assert.notEqual((await call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 500);
  const old = fs.existsSync(settings) ? fs.readFileSync(settings) : null, now = (await ok('GET', '/settings')).settings;
  fs.writeFileSync(settings, JSON.stringify({...now, ai: {...now.ai, main: {maker: 'openai', model: 'gpt-6.2-sol'}}}));
  await ok('PUT', `/projects/${id}/lines`, {from: view.prints.lines, lines: script.lines.map(({by: _, kind: __, ...l}: any, i: number) => (i ? l : {...l, text: '첫 문장을 새로 고쳐 적었습니다.'}))});
  const {status, body} = await call('POST', `/projects/${id}/job`, {kind: 'dub'});
  assert.deepEqual([status, body.error.quote.items.map((x: any) => x.name)], [402, ['GPT-6.2 Sol']]);
  if (old) fs.writeFileSync(settings, old); else fs.rmSync(settings);
});

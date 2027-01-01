import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {checksOf} from '../src/my-voice.ts';
import {fakeVoices, joined, leftOnly, NEW_KEYS, OTHER_KEYS, speech, VOICE_KEYS, type VoiceAct} from './fake-voice.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';

/** 내 목소리를 독립 검사하며 찾은 것. 회사에 남은 것을 지웠다고 하지 않는지, 잘못된 녹음을 보내지 않는지, 돈이 나간 것을 말하는지를 본다. 회사는 가짜다 */
const PORT = 24442, fake = await fakeVoices(), QWEN = {maker: 'qwen', model: 'qwen-audio-3.1-tts-flash'}, YES = {heard: true, agreed: true}, RATE = 24000;
let r: Ready, app: Ready['app'], id = '';
const call = async (method: string, at: string, body?: unknown, pay?: string) => app.call(method, at, body, pay ? {'x-pay': pay} : {});
const ok = async (method: string, at: string, body?: unknown, pay?: string) => { const x = await call(method, at, body, pay); assert.ok(x.status < 300, `${method} ${at} ${x.status} ${JSON.stringify(x.body.error)}`); return x.body; };
const add = async (bytes: Buffer, query: object = {}) => { const res = await fetch(`${app.url}/api/my-voices?${new URLSearchParams({name: '시험 목소리', owner: 'self', source: 'file', script: 'free', agreed: '1', ...query})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(bytes)}); return {status: res.status, body: (await res.json()) as any}; };
const mine = async (v: string) => (await ok('GET', '/my-voices')).voices.find((x: any) => x.id === v);
const dir = (v: string, ...name: string[]) => path.join(app.data, 'voices', v, ...name), get = () => ok('GET', `/projects/${id}`);
const spoken = () => fake.got.filter((g) => g.path.endsWith('SpeechSynthesizer')).length, created = () => fake.got.filter((g) => g.body?.input?.action === 'create_voice').length;
const pay = async (at: string, body?: unknown) => { const first = await call('POST', at, body); assert.equal(first.status, 402, JSON.stringify(first.body)); return call('POST', at, body, first.body.error.quote.id); };
const done = async () => { for (;;) { const p = await get(); if (p.job?.state !== 'running') return p; await wait(50); } };
const key = (keys: {qwen: string; elevenlabs: string}) => Promise.all((['qwen', 'elevenlabs'] as const).map((name) => ok('PUT', '/settings/keys', {name, key: keys[name]})));
const good = speech(66, {rate: 48000, loud: 0.36}), room = (seconds: number, noise = 0.001) => speech(seconds, {loud: 0, noise}), zero = (seconds: number) => speech(seconds, {loud: 0, noise: 0}), thump = () => speech(0.2, {loud: 0.98});
const grades = (body: any) => Object.fromEntries(checksOf(body).map((c) => [c.id, c.grade]));
const making = async (bytes = good, reader: object = QWEN) => { const v = (await add(bytes)).body.id; await ok('POST', `/my-voices/${v}/clones`, {...reader, ...YES}); return v as string; };

before(async () => {
  r = await ready(PORT, {lines: 4});
  id = r.base;
  fs.writeFileSync(path.join(r.dir, 'ai.json'), JSON.stringify(fake.hosts));
  await r.app.kill();
  app = await startApp(r.dir, PORT);
  await key(VOICE_KEYS);
});
beforeEach(() => { fake.plan.length = 0; });
after(async () => { await app?.kill(); await fake.close(); if (r) removeFolder(r.dir); });

test('1. 다른 계정의 키로 바꾼 뒤에는 지웠다고 하지 않는다. 같은 계정의 새 키면 상태를 확인한 뒤 지운다', async () => {
  for (const reader of [QWEN, {maker: 'elevenlabs', model: 'eleven_v4'}]) {
    const v = await making(good, reader), at = `/my-voices/${v}/clones/${reader.maker}`, there = () => (reader.maker === 'qwen' ? fake.state.qwen : fake.state.eleven).size, n = there(), text = fs.readFileSync(dir(v, 'voice.json'), 'utf8');
    assert.ok(!Object.values(VOICE_KEYS).some((k) => text.includes(k) || text.includes(k.slice(-8))), '키는 적지 않는다');
    await key(OTHER_KEYS);
    for (const path of [at, `/my-voices/${v}`]) {
      const x = await call('DELETE', path);
      assert.ok(x.status >= 400, `${path} ${JSON.stringify(x.body)}`);
      assert.match(`${x.body.error.message} ${x.body.error.next}`, /다른 API 키/);
    }
    assert.deepEqual([there(), (await mine(v)).clones.length, fs.existsSync(dir(v, 'voice.wav'))], [n, 1, true]);
    // 다른 계정에서 상태를 확인하면 찾지 못했다고만 한다
    assert.equal((await ok('POST', `${at}/check`)).found, false);
    assert.deepEqual([(await mine(v)).clones[0].state, there()], ['lost', n]);
    await key(NEW_KEYS);
    assert.ok((await call('DELETE', at)).status >= 400, '같은 계정인지 확인하기 전에는 지우지 않는다');
    assert.equal((await ok('POST', `${at}/check`)).found, true);
    assert.equal((await ok('DELETE', at)).voice.clones.length, 0);
    assert.equal(there(), n - 1);
    await key(VOICE_KEYS);
    await ok('DELETE', `/my-voices/${v}`);
  }
});

test('1. 만들기의 답을 못 받고 목록에도 없으면 찾지 못했다고 하고, 기록을 지울지는 이용자가 정한다', async () => {
  const v = (await add(good)).body.id;
  fake.plan.push('drop');
  await call('POST', `/my-voices/${v}/clones`, {...QWEN, ...YES});
  assert.equal((await ok('POST', `/my-voices/${v}/clones/qwen/check`)).found, false);
  assert.equal((await mine(v)).clones[0].state, 'lost');
  const x = await call('DELETE', `/my-voices/${v}/clones/qwen`);
  assert.match(`${x.body.error?.message} ${x.body.error?.next}`, /찾지 못했습니다.*남아 있을 수 있습니다/);
  assert.equal((await mine(v)).clones.length, 1);
  const n = fake.got.length;
  assert.equal((await ok('DELETE', `/my-voices/${v}/clones/qwen?only=record`)).voice.clones.length, 0);
  assert.equal(fake.got.length, n, '기록만 지울 때는 회사에 묻지 않는다');
  await ok('DELETE', `/my-voices/${v}`);
});

test('2. 한 문장을 읽는 사이에는 지우지 못하고, 앞의 것이 남긴 복제 음성은 켤 때 지운다. 녹음 원본은 남긴다', async () => {
  const v = await making();
  fake.plan.push('slow');
  const reading = pay(`/my-voices/${v}/try`, QWEN);
  await wait(500);
  const x = await call('DELETE', `/my-voices/${v}`), y = await call('DELETE', `/my-voices/${v}?only=here`);
  assert.deepEqual([x.status, y.status, (await reading).status], [409, 409, 200]);
  await ok('DELETE', `/my-voices/${v}`);
  assert.ok(!fs.existsSync(dir(v)));
  const [a, b] = ['v000000a1', 'v000000b2'];
  fs.mkdirSync(dir(a), {recursive: true}); fs.writeFileSync(dir(a, 'try-qwen-x.wav'), 'x'); fs.writeFileSync(dir(a, 'got-00000000.wav'), 'x');
  fs.mkdirSync(dir(b)); fs.writeFileSync(dir(b, 'try-qwen-x.wav'), 'x'); fs.writeFileSync(dir(b, 'original.wav'), '녹음'); fs.writeFileSync(dir(b, 'voice.wav'), '녹음');
  const w = await making();
  await ok('DELETE', `/my-voices/${w}?only=here`);
  fs.writeFileSync(dir(w, 'try-qwen-x.wav'), 'x');
  await app.kill();
  app = await startApp(r.dir, PORT);
  assert.ok(!fs.existsSync(dir(a)));
  assert.deepEqual([fs.readdirSync(dir(b)).sort(), fs.readdirSync(dir(w)), (await ok('GET', '/my-voices')).broken], [['original.wav', 'voice.wav'], ['voice.json'], [b]]);
  fs.rmSync(dir(b), {recursive: true});
  await ok('DELETE', `/my-voices/${w}/clones/qwen`);
});

test('3. 끝의 쿵 소리에 속지 않고, 자른 샘플에 말이 모자라면 보내지 않는다', async () => {
  // 말하고, 끝에서 마이크를 건드렸다
  const quiet = speech(30, {loud: 0.06}), bump = joined(RATE, quiet, thump(), room(0.3)), v = (await add(bump)).body.id, wav = path.join(r.dir, 'cut.wav');
  await ok('POST', `/my-voices/${v}/clones`, {...QWEN, ...YES});
  fs.writeFileSync(wav, Buffer.from(fake.got.findLast((g) => g.body?.input?.action === 'create_voice')!.body.input.audio.split(',')[1], 'base64'));
  const seconds = (fs.statSync(wav).size - 44) / 2 / RATE;
  assert.ok(seconds > 16 && seconds <= 20, `${seconds}초`);
  await ok('DELETE', `/my-voices/${v}`);
  // 앞의 쿵 뒤로 한참 쉬었다가 말한다. 앞의 조용한 곳을 보내지 않는다
  const late = (await add(joined(RATE, thump(), room(18), speech(25)))).body.id;
  await ok('POST', `/my-voices/${late}/clones`, {...QWEN, ...YES});
  await ok('DELETE', `/my-voices/${late}`);
  const n = created();
  for (const [name, bytes] of [['2초 말하고 23초 쉼', joined(RATE, speech(2), room(23))], ['숨소리가 섞인 방', joined(RATE, speech(2), room(12, 0.006), room(11, 0.0006))], ['띄엄띄엄 말함', joined(RATE, ...Array.from({length: 7}, () => [speech(2), room(9)]).flat())]] as const) {
    const {status, body} = await add(bytes);
    if (status === 200) { const x = await call('POST', `/my-voices/${body.id}/clones`, {...QWEN, ...YES}); assert.ok(x.status >= 400, `${name}: ${JSON.stringify(body.measured)}`); await ok('DELETE', `/my-voices/${body.id}`); }
  }
  assert.equal(created(), n);
});

test('4. 앞의 완전한 무음이 소음을 숨기지 않고, 한쪽 채널만 있는 스테레오의 찢어진 소리를 찾는다', async () => {
  const noisy = speech(30, {noise: 0.05});
  for (const [name, bytes] of [['앞', joined(RATE, zero(5), noisy)], ['뒤', joined(RATE, noisy, zero(5))], ['가운데', joined(RATE, noisy, zero(4), noisy)]] as const) assert.equal(grades((await add(bytes)).body).noise, 'bad', name);
  assert.equal(grades((await add(joined(RATE, zero(5), speech(30)))).body).noise, 'good');
  const one = (await add(leftOnly(RATE, speech(30, {clip: 5, loud: 0.36})))).body, whole = (await add(speech(30, {loud: 0.36}))).body, half = (await add(leftOnly(RATE, speech(30, {loud: 0.36})))).body;
  assert.equal(grades(one).clips, 'bad');
  assert.ok(Math.abs(half.measured.lufs - whole.measured.lufs) < 0.5, `한쪽만 있으면 그쪽을 쓴다: ${half.measured.lufs} ${whole.measured.lufs}`);
  for (const v of (await ok('GET', '/my-voices')).voices) await ok('DELETE', `/my-voices/${v.id}`);
});

test('5. 소리 없는 음성에도 요금이 나갔다고 하고, 문장 번호는 한 번만 적는다', async () => {
  const v = await making(), {voice} = (await get()).project;
  await ok('PATCH', `/projects/${id}`, {voice: {...voice, mine: {id: v, ...QWEN, owner: 'self'}}});
  fake.plan.push('silent');
  await pay(`/projects/${id}/job`, {kind: 'dub'});
  const {error} = (await done()).job, all = `${error.message} ${error.next}`;
  assert.match(all, /요금은 나갔습니다/);
  assert.equal(all.match(/번 문장/g)?.length, 1, all);
});

test('8. 문장 하나를 읽는 사이에는 전체 더빙을 시작하지 않는다', async () => {
  const line = (await get()).script.lines[0].id, first = await call('POST', `/projects/${id}/job`, {kind: 'dub'}), n = spoken();
  fake.plan.push('slow');
  const reading = pay(`/projects/${id}/lines/${line}/take`);
  await wait(500);
  assert.equal((await call('POST', `/projects/${id}/job`, {kind: 'dub'}, first.body.error.quote.id)).status, 409);
  assert.equal((await reading).status, 200);
  assert.equal(spoken(), n + 1);
  await pay(`/projects/${id}/job`, {kind: 'dub'});
  assert.deepEqual([(await done()).view.dubbed, spoken()], [true, n + 4]);
});

test('9. 1분 대본을 제대로 읽은 49초는 통과다', () => {
  const m = {seconds: 60, spoken: 49, rate: 48000, lufs: -20, peak: -6, clips: 0, noise: 40};
  assert.ok(checksOf({script: 'one', measured: m}).every((c) => c.grade === 'good'));
});

test('6, 12. 완성한 뒤 목소리를 바꿔도 화면과 저장 폴더의 설명은 영상을 만든 때의 목소리다', async () => {
  const p = await get(), folder = path.join(app.data, 'projects', id), {voice} = p.project;
  await ok('PATCH', `/projects/${id}`, {publish: {description: '설명', first: '설명', title_fix: null, title_reason: null, by: 'user', from: p.view.film.from}});
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'render/film.mp4'), '영상'); fs.writeFileSync(path.join(folder, 'render/film.srt'), '자막');
  const said = async (film: object, now: object) => {
    fs.writeFileSync(path.join(folder, 'render/film.json'), JSON.stringify({v: 1, from: p.view.film.from, seconds: p.view.total, frames: 100, size: 6, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: p.credits, parts: [], ...film}));
    await ok('PATCH', `/projects/${id}`, {voice: now});
    await ok('POST', `/projects/${id}/keep`, {open: true});
    const dir = path.join(folder, '완성본');
    return {text: fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith('업로드 설명'))!), 'utf8'), film: (await get()).film};
  };
  const old = await said({}, voice), made = await said({voice: 'allowed'}, voice), basic = await said({voice: 'basic'}, voice);
  assert.match(old.text, /제 목소리를 복제한 AI/, '적지 않은 옛 영상은 지금 고른 목소리로 본다');
  assert.match(made.text, /허락받은 사람의 목소리를 복제한 AI/);
  assert.match(basic.text, /음성은 AI로 만들었습니다/);
  assert.equal(made.film.voice, 'allowed');
  fs.rmSync(path.join(folder, 'render'), {recursive: true});
});

test('10. 읽을 문장이 없으면 키가 없거나 목소리를 지웠어도 더빙이 끝난다', async () => {
  await ok('DELETE', '/settings/keys/qwen');
  const n = spoken(), x = await call('POST', `/projects/${id}/job`, {kind: 'dub'});
  assert.equal(x.status, 202, JSON.stringify(x.body));
  assert.deepEqual([(await done()).job.state, spoken()], ['done', n]);
  await key(VOICE_KEYS);
});

test('11, 18. 회사에서 사라진 목소리를 알아보고, 사용 가능이라고 하지 않는다', async () => {
  const {project, script} = await get(), v = project.voice.mine.id, line = script.lines[1].id;
  fake.state.qwen.clear();
  const x = await pay(`/projects/${id}/lines/${line}/take`);
  assert.match(x.body.error.message, /이 목소리가 없습니다/);
  assert.ok(!/연결을 끊/.test(x.body.error.next), '없는 버튼을 안내하지 않는다');
  assert.equal((await mine(v)).clones[0].state, 'lost');
  assert.equal((await call('POST', `/projects/${id}/lines/${line}/take`)).status, 409, '값을 묻기 전에 막는다');
});

test('19. ElevenLabs의 권한 부족과 키 오류를 구분하고, 코드로 모르면 두 경우를 함께 알린다', async () => {
  const v = (await add(good)).body.id;
  const said = async (act: VoiceAct) => { fake.plan.push(act); const {error} = (await call('POST', `/my-voices/${v}/clones`, {maker: 'elevenlabs', model: 'eleven_v4', ...YES})).body; return `${error.message} ${error.next}`; };
  assert.match(await said('scope'), /권한/);
  assert.match(await said('locked'), /권한/);
  assert.match(await said('locked'), /API 키/);
  assert.match(await said('key'), /올바르지 않습니다/);
  fake.plan.push('locked');
  const {error} = (await call('PUT', '/settings/keys', {name: 'elevenlabs', key: VOICE_KEYS.elevenlabs})).body;
  assert.match(`${error.message} ${error.next}`, /올바르지 않거나.*권한/, '키를 넣을 때도 같다');
});

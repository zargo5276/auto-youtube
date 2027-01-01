import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {FIRST_LOOK} from '../src/look.ts';
import {MAKE_LIMITS, usdOfMade, usdToMake} from '../src/models.ts';
import {autoOrder, blockOf, clipSeconds, orderText, polished, withJosa} from '../src/order.ts';
import {peopleIn} from '../src/real.ts';
import {takeClip, Unreceived, waits} from '../src/server/connect/gemini-make.ts';
import {hosts} from '../src/server/connect/reply.ts';
import {fakeAi, KEYS} from './fake-ai.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';

/** 주문 글(0원)과 유료 AI로 만드는 이미지, 영상 클립. 회사는 가짜 서버다 */
const SAMPLE = path.join(import.meta.dirname, '../src/web/sample'), fake = await fakeAi();
/** 가짜 웹이 주는 사진과 바이트가 같으면 원래 출처의 자료로 다루므로 끝에 한 줄을 붙인다 */
const own = (name: string) => Buffer.concat([fs.readFileSync(path.join(SAMPLE, name)), Buffer.from('made by ai')]);
let r: Ready, app: Ready['app'], id = '', price = '';
const get = async () => (await app.call('GET', `/projects/${id}`)).body, scene = async (n: number) => (await get()).scenes.scenes[n];
const settled = async () => { for (let i = 0; i < 150; i++) { const p = await get(); if (!p.makes.some((m: any) => m.state !== 'failed' && !m.waiting)) return p; await wait(100); } throw new Error('끝나지 않았다'); };
const post = async (at: string, body: unknown, pay?: string) => { const res = await fetch(`${app.url}/api/projects/${id}${at}`, {method: 'POST', headers: {'x-app': '1', 'content-type': 'application/json', ...(pay && {'x-pay': pay})}, body: JSON.stringify(body)}); return {status: res.status, body: (await res.json()) as any}; };
/** 금액을 보고 확인한 것처럼 두 번 보낸다 */
const make = async (makes: unknown[]) => { const first = await post('/makes', {makes}); assert.equal(first.status, 402, JSON.stringify(first.body)); price = JSON.stringify(first.body.error.quote); const second = await post('/makes', {makes}, first.body.error.quote.id); assert.equal(second.status, 202, JSON.stringify(second.body)); };
const free = (s: any) => { Object.assign(s, {want: 'reference', shows: '창가에 놓인 빵', people: [], event: false}); };
/** 한 작업을 여러 번 적으면 마지막 것이 그 작업의 기록이다 */
const usage = () => { const file = path.join(app.data, 'usage.jsonl'); const all = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => ['image', 'clip'].includes(l.task)); return [...new Map(all.map((l, i) => [l.ref ?? i, l])).values()].filter((l) => l.count > 0); };
const spent = async () => { const {usage: {usd, unknown}} = await get(); return {usd, unknown}; };
const calls = () => fake.got.filter((g) => g.path.includes('/interactions'));

before(async () => {
  fake.state.image = own('launch.jpg');
  fake.state.clip = fs.readFileSync(path.join(SAMPLE, 'clip-launch.mp4'));
  r = await ready(24435, {lines: 4, find: true});
  app = r.app;
  id = r.base;
  fs.writeFileSync(path.join(r.dir, 'ai.json'), JSON.stringify(fake.hosts));
  await app.kill();
  r.change(id, 'scenes', (d) => { d.scenes.slice(1).forEach(free); });
  app = await startApp(r.dir, 24435);
});
after(async () => { await app?.kill(); await fake.close(); if (r) removeFolder(r.dir); });

test('주문 글에는 요청, 분위기, 색, 앞뒤 장면, 비율, 자막 자리가 들어간다. 실제 인물의 장면에서는 원래 내용을 옮기지 않는다', () => {
  const about = {scene: {want: 'reference' as const, people: [], event: false, shows: '창가에 놓인 빵', prefer: ['가까이'], avoid: ['사람'], order: {wish: '새벽빛', mood: true, image: null, clip: null}, look: null}, before: '부엌', after: '식탁', mood: '차분하고 쓸쓸하게', look: FIRST_LOOK, side: 'landscape' as const, seconds: 4.3};
  const text = autoOrder('image', about);
  for (const part of ['창가에 놓인 빵', '새벽빛', '차분하고 쓸쓸하게', '필름 색', '부엌', '식탁', '16:9', '아래', '글자, 숫자, 로고', '사람']) assert.ok(text.includes(part), part);
  assert.ok(!autoOrder('image', {...about, scene: {...about.scene, order: {...about.scene.order, mood: false}}}).includes('쓸쓸'));
  assert.match(autoOrder('image', {...about, side: 'portrait'}), /9:16/);
  assert.match(autoOrder('clip', about), /5-second.*single continuous shot[\s\S]*No dialogue/);
  assert.equal(clipSeconds(1), 3);
  assert.equal(clipSeconds(40), 15);
  const real = {...about, scene: {...about.scene, want: 'real' as const, people: ['존 영'], event: true, shows: '존 영이 우주복을 입고 서 있다', order: {wish: '빈 조종석', mood: true, image: null, clip: null}}};
  assert.doesNotMatch(autoOrder('image', real), /존 영|부엌/);
  assert.deepEqual(peopleIn('존영 선장', [{people: ['존 영']}]), ['존 영']);
  assert.ok(blockOf({want: 'real', people: [], event: null, order: null}, '', []));
  assert.equal(blockOf({want: 'real', people: [], event: false, order: null}, '빵', []), null, '실제 물건이 필요할 뿐인 장면은 만들 수 있다');
  assert.equal(blockOf(real.scene, '빈 조종석', [{people: ['존 영']}]), null);
  assert.ok(blockOf({want: 'reference', people: [], event: false, order: null}, '존 영이 웃는다', [{people: ['존 영']}]));
  // 고친 글은 그대로 두고, 그 뒤에 장면이 바뀐 것을 알린다
  const own = {...about, scene: {...about.scene, order: {...about.scene.order, image: {text: '내 글', base: text}}}};
  assert.deepEqual([orderText('image', own).text, orderText('image', own).stale, orderText('image', {...own, mood: '밝게'}).stale], ['내 글', false, true]);
});

test('밖에서 만든 그림을 넣으면 도구와 주문 글이 남고, 화면에 AI라고 적고, 완성본의 출처에도 적힌다', async () => {
  const s = await scene(1), url = `${app.url}/api/projects/${id}/files?${new URLSearchParams({name: 'x.jpg', allowed: '1', credit: '', tool: 'Gemini 앱', scene: s.id})}`;
  const put = async (u: string) => { const res = await fetch(u, {method: 'PUT', headers: {'x-app': '1'}, body: own('s65-10971.jpg')}); return {status: res.status, body: (await res.json()) as any}; };
  assert.equal((await put(url.replace(/&scene=.*/, ''))).status, 400, '장면 없이 도구만 오면 받지 않는다');
  const made = (await put(url)).body.id as string, before = (await get()).view.film.from;
  await r.ok('PATCH', `/projects/${id}/scenes`, [{id: s.id, pick: made, pick_by: 'user'}]);
  const p = await get(), m = p.media.media.find((x: any) => x.id === made);
  assert.deepEqual([m.ai.tool, m.ai.scene, m.ai.label, m.license, m.use], ['Gemini 앱', s.id, true, 'AI로 만든 이미지', 'ok']);
  assert.match(m.ai.prompt, /창가에 놓인 빵/);
  assert.ok(p.credits.find((c: any) => c.id === made).ai);
  assert.match(p.credit_text, /AI로 만든 이미지, Gemini 앱/);
  assert.notEqual(p.view.film.from, before);
  await r.ok('PATCH', `/projects/${id}/media/${made}`, {label: false});
  assert.notEqual((await get()).view.film.from, p.view.film.from, '표시를 끄면 다시 만들어야 한다');
});

test('AI로 다듬은 글에 이름이 없고, 실제 인물의 장면이면 대신 보여 줄 것 셋을 받는다', async () => {
  const real = await post(`/scenes/${(await scene(0)).id}/order`, {}), plain = await post(`/scenes/${(await scene(2)).id}/order`, {});
  assert.deepEqual([real.status, real.body.image, real.body.instead.length], [200, null, 3]);
  assert.match(plain.body.image, /창가/);
  assert.equal((await scene(2)).order, null, '제안만 돌려준다');
});

test('키가 없으면 보내지 않고, 실제 인물의 장면과 이름이 든 글은 서버도 막는다', async () => {
  const s = await scene(0), other = await scene(2);
  assert.match((await post('/makes', {makes: [{scene: other.id, kind: 'image'}]})).body.error.message, /키가 없습니다/);
  assert.equal((await app.call('PUT', '/settings/keys', {name: 'gemini_paid', key: KEYS.gemini_paid})).status, 200);
  const no = await post('/makes', {makes: [{scene: other.id, kind: 'image'}, {scene: s.id, kind: 'image'}]});
  assert.deepEqual([no.status, /실제 인물/.test(no.body.error.message)], [400, true], '하나라도 안 되면 모두 보내지 않는다');
  r.change(id, 'scenes', (d) => { d.scenes[2].order = {wish: '', mood: true, image: {text: '존 영이 빵을 먹는다', base: ''}, clip: null}; });
  assert.match((await post('/makes', {makes: [{scene: other.id, kind: 'image'}]})).body.error.message, /존 영/);
  r.change(id, 'scenes', (d) => { d.scenes[2].order = null; });
  assert.equal(calls().length, 0);
});

test('금액을 확인해야 만들고, 만든 것은 후보로만 들어간다. 확인한 뒤 글이 바뀌면 다시 묻는다', async () => {
  const s = await scene(2), body = {makes: [{scene: s.id, kind: 'image'}]}, first = await post('/makes', body);
  assert.deepEqual([first.status, first.body.error.quote.items[0].amount], [402, '이미지 1장']);
  assert.ok(Math.abs(first.body.error.quote.usd - usdToMake('image')) < 1e-9);
  await r.ok('PATCH', `/projects/${id}/scenes`, [{id: s.id, order: {wish: '노을', mood: true, image: null, clip: null}}]);
  assert.equal((await post('/makes', body, first.body.error.quote.id)).status, 402);
  assert.equal(calls().length, 0);
  await make(body.makes);
  const p = await settled(), sent = calls()[0]!.body, m = p.media.media.find((x: any) => x.ai?.scene === s.id);
  assert.deepEqual([sent.model, sent.store, sent.response_format], ['gemini-nano-banana-3', false, {type: 'image', aspect_ratio: '16:9', image_size: '2K', mime_type: 'image/jpeg'}]);
  assert.match(sent.input[0].text, /노을/);
  assert.deepEqual([m.ai.model, m.ai.tool, p.scenes.scenes[2].pick, p.makes], ['gemini-nano-banana-3', '나노바나나 3', s.pick, []]);
  assert.ok(Math.abs(usage().at(-1).est_usd - usdOfMade('image', {input: 400, text: 200, made: 1680})) < 1e-9);
});

test('여럿 가운데 하나가 실패해도 만든 것은 남고, 돈이 나갔는지 구별해 알린다', async () => {
  const [, a, b] = (await get()).scenes.scenes, before = (await get()).media.media.length;
  fake.plan.push('busy');
  await make([{scene: a.id, kind: 'image'}, {scene: b.id, kind: 'image'}]);
  let p = await settled();
  assert.deepEqual(p.makes.map((m: any) => m.error.paid), ['maybe']);
  assert.ok(p.media.media.length >= before);
  await r.ok('DELETE', `/projects/${id}/makes/${p.makes[0].id}`);
  assert.deepEqual((await get()).makes, []);
  fake.plan.push('day', 'day');
  const n = calls().length;
  await make([{scene: a.id, kind: 'image'}, {scene: b.id, kind: 'image'}, {scene: (await scene(3)).id, kind: 'image'}]);
  p = await settled();
  assert.deepEqual(p.makes.map((m: any) => m.error.paid), ['no', 'no', 'no']);
  assert.equal(calls().length - n, 2, '한도에 걸린 뒤의 것은 보내지 않는다');
  fake.plan.push('refuse');
  await make([{scene: a.id, kind: 'image'}]);
  p = await settled();
  assert.deepEqual([p.makes.find((m: any) => m.scene === a.id).error.message, p.makes.length], ['AI가 이 내용을 만들지 않겠다고 했습니다', 3]);
});

test('영상 클립은 번호를 먼저 저장한다. 앱을 껐다 켜도 이어서 받고, 새로 시키지 않는다', async () => {
  const s = await scene(2);
  fake.state.polls = 1000;
  await make([{scene: s.id, kind: 'clip'}]);
  for (;;) { const m = (await get()).makes.find((x: any) => x.kind === 'clip'); if (m?.state === 'working') break; await wait(50); }
  const asked = calls().filter((g) => g.method === 'POST' && g.body.response_format.type === 'video');
  assert.deepEqual([asked.length, asked[0]!.body.background, asked[0]!.body.store, asked[0]!.body.response_format], [1, true, true, {type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: `${clipSeconds(3)}s`, delivery: 'uri'}]);
  await app.kill();
  app = await startApp(r.dir, 24435);
  const file = r.file(id, 'makes'), was = fs.readFileSync(file, 'utf8'), stopped = (await get()).makes.find((x: any) => x.kind === 'clip');
  assert.equal(stopped.waiting, true);
  assert.equal(fs.readFileSync(file, 'utf8'), was, '여는 것만으로 파일을 바꾸지 않는다');
  assert.equal((await post('/makes', {makes: [{scene: s.id, kind: 'clip'}]})).status, 409, '받지 않은 것이 있으면 또 시키지 않는다');
  fake.state.asked.set('clip-1', 0);
  assert.equal((await post('/makes/resume', {})).status, 202);
  const p = await settled(), m = p.media.media.find((x: any) => x.ai && x.kind === 'clip');
  assert.deepEqual([m.ai.scene, m.license, m.ai.model], [s.id, 'AI로 만든 영상', 'gemini-omni-1.2-flash']);
  assert.equal(calls().filter((g) => g.method === 'POST' && g.body?.response_format?.type === 'video').length, 1);
  assert.equal(usage().filter((u) => u.task === 'clip').length, 1);
});

test('뒤에서 만들기를 받지 않는 모델이면 흘려받아 번호를 얻고, 끊겨도 그 번호로 받는다. 번호를 받은 뒤의 실패는 요금이 나갔을 수 있다', async () => {
  const s = await scene(3);
  Object.assign(fake.state, {background: false, polls: 0});
  // 앞의 것과 같은 파일이면 한 자료로 합쳐진다
  await make([{scene: s.id, kind: 'clip'}]);
  let p = await settled();
  assert.deepEqual(p.makes.filter((m: any) => m.kind === 'clip'), []);
  assert.equal(p.media.media.filter((m: any) => m.ai && m.kind === 'clip').at(-1).ai.scene, s.id);
  fake.state.end = 'limit';
  await make([{scene: s.id, kind: 'clip'}]);
  p = await settled();
  assert.deepEqual([p.makes.find((m: any) => m.kind === 'clip').state, p.makes.find((m: any) => m.kind === 'clip').error.paid], ['failed', 'maybe']);
  Object.assign(fake.state, {end: 'completed', background: true});
});

const clipOf = (p: any, s: any) => p.makes.find((m: any) => m.kind === 'clip' && m.scene === s.id), resume = async () => { assert.equal((await post('/makes/resume', {})).status, 202); return settled(); };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`), CLIP = usdOfMade('clip', {input: 300, text: 0, made: 23168});

test('시킨 영상을 받지 못하면 번호를 버리지 않는다. 키를 되돌리면 이어서 받고, 금액은 한 번만 센다', async () => {
  const s = await scene(3), ask = {scene: s.id, kind: 'clip'}, before = await spent();
  Object.assign(fake.state, {polls: 0, deny: true});
  await make([ask]);
  let m = clipOf(await settled(), s);
  assert.deepEqual([m.waiting, m.error.paid, /시킨 키/.test(m.error.next)], [true, 'maybe', true]);
  assert.deepEqual(await spent(), {usd: before.usd, unknown: before.unknown + 1}, '받지 못한 작업은 금액 모름이다');
  Object.assign(fake.state, {deny: false, gone: true});
  m = clipOf(await resume(), s);
  assert.deepEqual([m.waiting, m.error.paid, /시킨 키/.test(m.error.next)], [true, 'maybe', true], '다른 키로 물으면 없는 번호라고 답한다');
  Object.assign(fake.state, {gone: false, uri: 'https://elsewhere.example.org/v.mp4'});
  m = clipOf(await resume(), s);
  assert.deepEqual([m.waiting, m.error.paid], [true, 'yes'], '만들어졌지만 받지 못했다');
  fake.state.uri = null;
  assert.equal(clipOf(await resume(), s), undefined);
  const after = await spent();
  assert.equal(after.unknown, before.unknown);
  near(after.usd - before.usd, CLIP);
});

test('이어서 받는 여럿 가운데 하나가 키 때문에 막혀도 나머지의 번호를 버리지 않는다', async () => {
  const all = (await get()).scenes.scenes.slice(1);
  Object.assign(fake.state, {polls: 0, deny: true});
  await make(all.map((s: any) => ({scene: s.id, kind: 'clip'})));
  let p = await settled();
  assert.ok(p.makes.some((m: any) => m.waiting));
  p = await resume();
  const left = JSON.parse(fs.readFileSync(r.file(id, 'makes'), 'utf8')).makes.filter((m: any) => m.remote && m.state === 'failed' && m.error.paid === 'no');
  assert.deepEqual(left, []);
  fake.state.deny = false;
  assert.deepEqual((await resume()).makes.filter((m: any) => m.waiting), []);
});

test('기다리는 작업은 닫을 수 있고, 닫은 뒤에는 새로 시킬 수 있다', async () => {
  const s = await scene(3), ask = {scene: s.id, kind: 'clip'};
  fake.state.gone = true;
  await make([ask]);
  const m = clipOf(await settled(), s);
  assert.equal((await post('/makes', {makes: [ask]})).status, 409);
  await r.ok('DELETE', `/projects/${id}/makes/${m.id}`);
  assert.equal(clipOf(await get(), s), undefined);
  assert.equal((await post('/makes', {makes: [ask]})).status, 402);
  const n = calls().length;
  await resume();
  assert.equal(calls().length, n, '닫은 것은 다시 묻지 않는다');
  fake.state.gone = false;
});

test('열 수 없는 파일은 요금이 나간 실패다. 갇히지 않고 다시 만들 수 있다', async () => {
  const s = await scene(3), ask = {scene: s.id, kind: 'clip'}, good = fake.state.clip;
  for (const bad of [Buffer.from('<html>'), good.subarray(0, 600)]) {
    const before = await spent();
    fake.state.clip = bad;
    await make([ask]);
    const m = clipOf(await settled(), s), after = await spent();
    assert.deepEqual([m.state, m.waiting, m.error.paid], ['failed', false, 'yes']);
    near(after.usd - before.usd, CLIP);
    await resume();
    assert.deepEqual(await spent(), after);
  }
  fake.state.clip = good;
});

test('디스크가 가득 차 저장하지 못한 것은 비운 뒤에 다시 받고, 몇 번을 받아도 금액은 한 번이다', async () => {
  const s = await scene(3), before = await spent(), full = path.join(r.dir, 'full.txt');
  fake.state.polls = 1;
  await make([{scene: s.id, kind: 'clip'}]);
  for (;;) { if (clipOf(await get(), s)?.state === 'working') break; await wait(50); }
  fs.writeFileSync(full, '');
  let p = await settled();
  assert.equal(clipOf(p, s).waiting, true);
  assert.equal(clipOf(await resume(), s).waiting, true);
  fs.rmSync(full);
  p = await resume();
  assert.equal(clipOf(p, s), undefined);
  near((await spent()).usd - before.usd, CLIP);
  fake.state.polls = 0;
});

test('중지하거나 앱이 꺼져 받지 못한 것도 사용량에 금액 모름으로 남고, 다시 만들면 앞의 알림은 닫힌다', async () => {
  const s = await scene(1), ask = {scene: s.id, kind: 'image'}, before = await spent(), n = calls().length;
  fake.plan.push('hang');
  await make([ask]);
  for (;;) { if (calls().length > n) break; await wait(50); }
  await app.kill();
  app = await startApp(r.dir, 24435);
  let p = await get();
  assert.deepEqual(p.makes.filter((m: any) => m.scene === s.id && m.kind === 'image').map((m: any) => [m.state, m.error.paid]), [['failed', 'maybe']]);
  assert.deepEqual(await spent(), {usd: before.usd, unknown: before.unknown + 1});
  await make([ask]);
  p = await settled();
  assert.deepEqual(p.makes.filter((m: any) => m.scene === s.id && m.kind === 'image'), []);
  const c = await scene(3), was = await spent();
  fake.state.polls = 1000;
  await make([{scene: c.id, kind: 'clip'}]);
  for (;;) { if (clipOf(await get(), c)?.state === 'working') break; await wait(50); }
  await r.ok('DELETE', `/projects/${id}/makes`);
  await settled();
  assert.deepEqual(await spent(), {usd: was.usd, unknown: was.unknown + 1});
  for (const key of fake.state.asked.keys()) fake.state.asked.set(key, 0);
  await resume();
  const after = await spent();
  assert.equal(after.unknown, was.unknown);
  near(after.usd - was.usd, CLIP);
  fake.state.polls = 0;
});

test('AI로 만든 파일을 내 파일로 다시 넣어도 이용 조건과 출처, 만든 기록이 그대로다', async () => {
  const s = await scene(1), at = (more: object) => `${app.url}/api/projects/${id}/files?${new URLSearchParams({name: 'again.jpg', allowed: '1', credit: '내가 찍음', ...more})}`;
  const put = async (url: string, body: Buffer) => ((await (await fetch(url, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(body)})).json()) as any).id as string, row = async (m: string) => (await get()).media.media.find((x: any) => x.id === m);
  for (const [file, tool] of [['s65-10971.jpg', 'Gemini 앱'], ['launch.jpg', '나노바나나 3']] as const) {
    const old = (await get()).media.media.find((m: any) => m.ai?.tool === tool), again = await put(at({}), own(file)), now = await row(again);
    assert.equal(again, old.id);
    assert.deepEqual([now.license, now.credit, now.use, now.ai], [old.license, old.credit, old.use, old.ai]);
  }
  const paid = (await get()).media.media.find((m: any) => m.ai?.tool === '나노바나나 3');
  await put(at({tool: 'ChatGPT', scene: s.id}), own('launch.jpg'));
  const now = await row(paid.id);
  assert.deepEqual([now.ai.tool, now.ai.model, now.ai.prompt, now.credit], [paid.ai.tool, paid.ai.model, paid.ai.prompt, paid.credit]);
});

test('파일이 한도보다 크면 받지 않고, 만들어진 것은 안다', async () => {
  const old = {...waits}, was = hosts.gemini;
  Object.assign(waits, {biggest: 10});
  hosts.gemini = fake.hosts.gemini;
  Object.assign(fake.state, {polls: 0, uri: `${fake.hosts.gemini}/v1beta/files/x`});
  fake.state.asked.set('clip-900', 0);
  try { await assert.rejects(takeClip('clip-900', KEYS.gemini_paid, new AbortController().signal), (e: unknown) => e instanceof Unreceived && e.why === 'big' && e.made?.made === 23168); }
  finally { Object.assign(waits, old); hosts.gemini = was; fake.state.uri = null; }
});

test('다듬은 글은 시킨 종류에만 넣고, 기다리는 사이에 고친 글은 덮지 않는다', () => {
  const none = {wish: '', mood: true, image: null, clip: null}, made = {text: '다듬은 글', base: '시킬 때의 글'}, typed = {...none, image: {text: '내 글', base: ''}};
  assert.deepEqual(polished('image', null, {...none, wish: '새벽'}, made), {image: made});
  assert.deepEqual(polished('image', null, {...none, clip: {text: '클립 글', base: ''}}, made), {image: made});
  assert.equal(polished('image', none, typed, made), null);
  assert.equal(polished('image', typed, none, made), null, '되돌린 것도 고친 것이다');
});

test('조사는 앞말의 받침을 따른다', async () => {
  assert.deepEqual([withJosa('영상 클립', ['을', '를']), withJosa('이미지', ['을', '를']), withJosa('영상 클립', ['이', '가'])], ['영상 클립을', '이미지를', '영상 클립이']);
  const s = await scene(3);
  fake.state.gone = true;
  await make([{scene: s.id, kind: 'clip'}]);
  await settled();
  assert.match((await post('/makes', {makes: [{scene: s.id, kind: 'clip'}]})).body.error.message, /영상 클립을 이미/);
  fake.state.gone = false;
  await resume();
});

test('사본에는 끝난 것만 따라가고, 만드는 중에는 복사하지 않는다', async () => {
  const s = await scene(2);
  fake.state.polls = 1000;
  await make([{scene: s.id, kind: 'clip'}]);
  for (;;) { if ((await get()).makes.some((x: any) => x.state === 'working')) break; await wait(50); }
  assert.equal((await app.call('POST', `/projects/${id}/copy`)).status, 409);
  await r.ok('DELETE', `/projects/${id}/makes`);
  await settled();
  const copy = (await r.ok('POST', `/projects/${id}/copy`)).id;
  assert.deepEqual((await r.get(copy)).makes, []);
  assert.equal((await get()).makes.find((x: any) => x.kind === 'clip' && x.scene === s.id).waiting, true);
});

test('서버를 끄라고 하면 이미 보낸 유료 이미지는 받은 뒤에 꺼지고, 보내지 않은 것은 요금 없이 끝난다', async () => {
  Object.assign(fake.state, {polls: 1, slow: 2500});
  // 바이트가 같은 그림은 한 자료로 다루므로 줄 때마다 다르게 한다
  let n = 0;
  Object.defineProperty(fake.state, 'image', {get: () => Buffer.concat([own('launch.jpg'), Buffer.from(`${n++}`)])});
  const all = (await get()).scenes.scenes.slice(1).map((s: any) => s.id) as string[], asked = [...all, ...all].map((scene) => ({scene, kind: 'image'})), before = calls().length, had = (await get()).media.media.length;
  await make(asked.slice(0, MAKE_LIMITS.together + 1));
  while (calls().length === before) await wait(50);
  const late = wait(300).then(() => post('/makes', {makes: [asked[0]]}).then(({status, body}) => ({status, message: body.error?.message}), () => null));
  assert.equal(await app.close(), 0);
  await late;
  const sent = calls().length - before;
  fake.state.slow = 0;
  app = await startApp(r.dir, 24435);
  const p = await get();
  assert.equal(p.media.media.length - had, sent, '보낸 만큼 자료가 남는다');
  assert.ok(sent <= MAKE_LIMITS.together, `${sent}`);
  assert.ok(p.makes.every((m: any) => m.state !== 'working' || m.waiting), JSON.stringify(p.makes));
  assert.ok(p.makes.some((m: any) => m.kind === 'image' && m.error?.message === '서버가 다시 시작되어 보내지 않았습니다' && m.error.paid === 'no'));
});

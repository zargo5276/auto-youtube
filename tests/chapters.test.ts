import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {chaptersOf, chapterText, chapterTime, chapterTrouble} from '../src/chapters.ts';
import {FilmFile, Project, ProjectPatch, SoundInfo, SoundPatch} from '../src/schema.ts';
import {finished, markDone} from './finished.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 유튜브 챕터와 AI 음악 표시, 그리고 그 칸이 없던 때의 영상. AI와 음성은 가짜다 */
let r: Ready, id = '';
before(async () => { r = await ready(24443, {lines: 7, find: true}); id = await finished(r, 48); await markDone(r, id); });
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });

const names: Record<string, string> = {a: '도입', b: '사건', c: '결말'}, of = (rows: [string, number][], total: number) => chaptersOf(rows.map(([section, start]) => ({section, start})), (x) => names[x], total);

test('챕터: 00:00부터 구간마다 한 줄. 3개보다 적거나 하나라도 10초보다 짧으면 넣지 않는다', () => {
  assert.equal(of([['a', 0.4], ['a', 5], ['b', 12.9], ['c', 75.2]], 90).text, '00:00 도입\n00:12 사건\n01:15 결말');
  assert.equal(of([['a', 0], ['b', 12]], 90).text, '', '둘뿐');
  assert.equal(of([['a', 0], ['b', 9.9], ['c', 40]], 90).text, '', '첫 구간이 짧다');
  assert.equal(of([['a', 0], ['b', 20], ['c', 40]], 49.9).text, '', '마지막 구간이 짧다');
  assert.equal(of([['a', 0], ['b', 20], ['c', 40]], 50).text, '00:00 도입\n00:20 사건\n00:40 결말', '꼭 10초');
  assert.deepEqual([chapterTime(59.9), chapterTime(3599), chapterTime(3661)], ['00:59', '59:59', '1:01:01']);
});

test('챕터: 고친 글이 유튜브 조건에 맞지 않으면 까닭을 알리고 설명에 넣지 않는다', () => {
  const why = (text: string) => chapterTrouble(text, 60) ?? '';
  assert.equal(why('00:00 처음\n0:20 가운데\n00:40 끝'), '');
  assert.match(why('00:00 처음\n00:20 가운데'), /3개 이상/);
  assert.match(why('00:05 처음\n00:20 가운데\n00:40 끝'), /00:00이어야/);
  assert.match(why('00:00 처음\n00:40 가운데\n00:20 끝'), /2번째/);
  assert.match(why('00:00 처음\n00:20 가운데\n00:55 끝'), /3번째/);
  assert.match(why('00:00 처음\n가운데\n00:40 끝'), /시각을 먼저/);
  assert.match(why('00:00 처음\n00:20\n00:40 끝'), /이름이 없는/);
  const auto = {text: '00:00 가\n00:20 나\n00:40 다'};
  assert.equal(chapterText(null, auto, 60), auto.text);
  assert.equal(chapterText({text: ''}, auto, 60), '', '지우면 넣지 않는다');
  assert.equal(chapterText({text: '00:10 가'}, auto, 60), '', '맞지 않는 글을 넣지 않는다');
});

const root = () => path.join(r.app.data, 'projects', id), uploaded = async () => { await r.ok('POST', `/projects/${id}/keep`, {open: true}); return fs.readFileSync(path.join(root(), '완성본/업로드 설명.txt'), 'utf8').replaceAll('\r\n', '\n'); };
test('완성한 영상의 설명에 챕터가 들어가고, 고치거나 지운 것이 저장 폴더에도 그대로 간다', async () => {
  const {chapters, project, script, view} = await r.get(id);
  assert.match(chapters.text, /^00:00 /);
  assert.equal(chapters.text.split('\n').length, script.sections.length);
  assert.equal(chapterTrouble(chapters.text, view.total), null);
  await r.ok('PATCH', `/projects/${id}`, {publish: {description: '설명입니다', first: '설명입니다', title_fix: null, title_reason: null, by: 'user', from: view.film.from}});
  assert.ok((await uploaded()).includes(`설명입니다\n\n${chapters.text}\n\n`));
  const own = chapters.text.replace(/^00:00 .*/, '00:00 고친 이름');
  await r.ok('PATCH', `/projects/${id}`, {chapters: {text: own, times: chapters.times}});
  await r.ok('PATCH', `/projects/${id}`, {title: project.title});
  assert.equal((await r.get(id)).project.chapters.text, own, '다른 칸만 고쳐도 남는다');
  assert.ok((await uploaded()).includes('00:00 고친 이름'));
  assert.equal((await r.get(id)).state.status, 'done', '챕터를 고쳐도 영상을 다시 만들지 않는다');
  await r.ok('PATCH', `/projects/${id}`, {chapters: {text: '', times: chapters.times}});
  assert.ok(!(await uploaded()).includes('00:00'));
  await r.ok('PATCH', `/projects/${id}`, {chapters: null});
});

test('완성한 뒤에 고치면 그 영상을 만들 때의 챕터를 쓰고, 적어 두지 않은 옛 영상에는 넣지 않는다', async () => {
  const film = path.join(root(), 'render/film.json'), was = JSON.parse(fs.readFileSync(film, 'utf8')), {chapters} = await r.get(id), put = (x: object) => fs.writeFileSync(film, JSON.stringify({...was, ...x}));
  const other = '0'.repeat(16);
  put({from: other});
  assert.equal((await r.get(id)).chapters.text, '');
  put({from: other, chapters: {text: '00:00 그때', times: '0 90'}});
  assert.equal((await r.get(id)).chapters.text, '00:00 그때');
  put({});
  assert.equal((await r.get(id)).chapters.text, chapters.text);
  await r.ok('PATCH', `/projects/${id}`, {format: 'short'});
  assert.equal((await r.get(id)).chapters.text, '', '쇼츠');
  await r.ok('PATCH', `/projects/${id}`, {format: 'long'});
});

test('새 칸이 없는 옛 파일이 그대로 열리고, 다른 칸만 보내도 기본값이 저장한 것을 지우지 않는다', async () => {
  const file = path.join(root(), 'project.json'), {chapters: _, ...old} = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(old));
  assert.equal((await r.get(id)).project.chapters, null);
  assert.equal(Project.parse(old).chapters, null);
  const {chapters: __, ...film} = JSON.parse(fs.readFileSync(path.join(root(), 'render/film.json'), 'utf8'));
  assert.equal(FilmFile.parse(film).chapters, null);
  const info = {title: '곡', author: '', page_url: null, license: 'own', terms: '', content_id: 'no', received: '2026-12-31'};
  assert.equal(SoundInfo.parse(info).ai, 'unknown', '처음 값은 모름');
  assert.deepEqual(SoundPatch.parse({title: '새 이름'}), {title: '새 이름'});
  assert.deepEqual(ProjectPatch.parse({title: '새 이름'}), {title: '새 이름'});
});

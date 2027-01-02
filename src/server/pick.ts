import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkPick, within} from '../ai/checks.ts';
import {message} from '../ai/message.ts';
import {ask} from './connect/ask.ts';
import type {Content} from './connect/claude.ts';
import type {Mark, ScenePatch} from '../schema.ts';
import {search, type Found, type Source} from './connect/found.ts';
import {addDrawn, planDrawn, withBack} from './drawn.ts';
import {ff} from './ffmpeg.ts';
import {AppError, editPart, openEdit, patchProject, print, projectDir, readPart, readProject} from './files.ts';
import type {Work} from './jobs.ts';
import {addFound, dropUnused, receive, type Item} from './media.ts';
import {LIMITS, TONES} from '../look.ts';
import {saveLines, sourcesOf, twice} from './story.ts';
import {allowed, fromLibrary, isLocked, partsOf, printPick, printScript, readAsks, viewOf, type Scene} from './view.ts';

/** 장면마다 후보를 찾아 고른다. 자료 시험(P5) 뒤에 바뀔 값은 모두 여기에 있다. 밖에서는 pickScenes만 부른다 */

/** 검색 순서. 번호는 장면의 검색어 자리와 결과의 쪽이다. 첫 번에 맞는 것이 없으면 두 번째를 한다 */
const ROUNDS: {query: number; page: number}[][] = [[{query: 0, page: 1}, {query: 1, page: 1}], [{query: 2, page: 1}, {query: 0, page: 2}]];
/** 거르는 조건: 긴 쪽의 픽셀 수 */
const LONG_SIDE = 1000;
/** 한 장면에 보일 후보와, 그 가운데 영상 클립의 수. 클립은 받아서 그림을 뽑아야 해 적게 한다 */
const CANDIDATES = 8, CLIPS = {any: 1, photo: 0, clip: 3} as const;
/** 조사하면서 찾아 둔 자료에서 넣는 수 */
const FROM_LIBRARY = 3;
/** AI에게 한 번에 보일 장면 수와 함께 부르는 수 */
const SCENES = 4, AT_ONCE = 2;
/** 지도, 문서, 숫자처럼 그려서 만드는 장면과 사진 위 표시는 저마다 열 장면에 하나까지다. 열 장면이 안 되면 하나까지 둔다 (docs/39 4장) */
const mostOf = (scenes: number) => Math.max(1, Math.floor(scenes / 10));
/** 고르기 AI에게 보일 그림의 크기. 이 안에 들어가게 줄인다 */
export const SHEET = {width: 448, height: 252};
/** 작은 그림의 명암 차례가 이만큼만 다르면 같은 사진으로 본다(64칸 가운데) */
const SAME = 5;

/** AI가 짚은 자리를 제안으로 담는다. 실제 자료의 사진에서, 여럿 가운데 하나를 가리킬 때만이다. 이름은 자료 설명에 적혀 있을 때만 옮긴다. 확인하기 전에는 영상에 나오지 않는다 */
export function checkedMark(mark: {kind: Mark['kind']; at: number[]; size: number[]; name: string; evidence: string} | null, m: Pick<Item, 'id' | 'kind' | 'drawn' | 'ai' | 'title' | 'description'>, {relation, seconds, people}: {relation: string | null; seconds: number; people: string[]}): Mark | null {
  // 사진을 거의 채우는 대상은 표시할 까닭이 없다
  if (!mark || m.kind !== 'photo' || m.drawn || m.ai || relation !== 'real' || seconds < 2.5 || Math.min(...mark.size) < 0.01 || mark.size[0]! * mark.size[1]! > 0.35) return null;
  const name = mark.name.trim(), evidence = mark.evidence.trim(), known = within(evidence, `${m.title}\n${m.description}`), english = people.flatMap((p) => { const [, korean, other] = /^(.+?)\s*\((.+)\)$/.exec(p) ?? []; return korean?.trim() === name && other ? [other] : []; });
  const named = name !== '' && name.length <= LIMITS.markName && known && [name, ...english].some((n) => within(n, evidence));
  // 이름 없이 가리키는 선만 있으면 무엇을 가리키는지 알 수 없다
  return {kind: mark.kind === 'line' && !named ? 'ring' : mark.kind, media: m.id, at: [mark.at[0]!, mark.at[1]!], size: [mark.size[0]!, mark.size[1]!], name: named ? name : '', evidence: named ? evidence.slice(0, 500) : '', by: 'ai', ok: false};
}
const NAMES = {commons: '위키미디어', nasa: 'NASA', pixabay: 'Pixabay', mine: '내 파일', made: '직접 제작'} as const;
type Candidate = Scene['candidates'][number];
type Look = {id: string; images: string[]; start: number};

/* ───────── 그림 ───────── */

const small = new Map<string, string>();
/** 그림 파일이나 영상 클립의 한때를 작은 그림으로. 파일 이름이 내용의 지문이라 같은 것은 다시 줄이지 않는다 */
async function shrink(file: string, at: number | null): Promise<string | null> {
  const key = `${path.basename(file)} ${at}`, made = small.get(key) ?? await shrinkNow(file, at);
  if (made === null) return null;
  small.set(key, made);
  if (small.size > 300) small.delete(small.keys().next().value!);
  return made;
}
async function shrinkNow(file: string, at: number | null): Promise<string | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-')), out = path.join(dir, 'a.jpg'), {width, height} = SHEET;
  try {
    await ff('ffmpeg', ['-y', '-v', 'error', ...(at === null ? [] : ['-ss', at.toFixed(2)]), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2`, '-q:v', '4', out]);
    return fs.readFileSync(out).toString('base64');
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
  }
}
/** AI에게 보일 그림. 영상 클립은 이 장면에 실제로 나올 구간의 처음, 가운데, 끝이다. 볼 수 없으면 null */
export async function lookAt(project: string, m: Item, seconds: number, start: number | null = null): Promise<Look | null> {
  const dir = projectDir(project);
  if (m.kind !== 'clip') {
    const image = m.thumb && !m.drawn ? await shrink(path.join(dir, 'thumbs', m.thumb), null) : null;
    return image === null ? null : {id: m.id, images: [image], start: 0};
  }
  if (!m.file || !m.seconds) return null;
  // 긴 클립의 앞은 제목이나 빈 화면인 일이 많아 가운데를 쓴다
  const from = start ?? (m.seconds > seconds * 2 ? Math.round((m.seconds - seconds) * 5) / 10 : 0), end = Math.min(m.seconds, from + seconds) - 0.15, images: string[] = [];
  for (const at of [from + 0.05, (from + end) / 2, end]) {
    const image = await shrink(path.join(dir, 'assets', m.file), Math.max(0, at));
    if (image === null) return null;
    images.push(image);
  }
  return {id: m.id, images, start: from};
}
export const picture = (name: string, data: string): Content => [{type: 'text', text: name}, {type: 'image', source: {type: 'base64', media_type: 'image/jpeg', data}}];
export const PARTS = ['처음', '가운데', '끝'];

const marks = new Map<string, string>();
/** 그림의 밝고 어두운 차례. 크기만 다른 같은 사진을 알아보는 데 쓴다 */
async function markOf(project: string, {thumb}: Item): Promise<string | null> {
  if (!thumb || thumb.endsWith('.svg')) return null;
  const old = marks.get(thumb);
  if (old !== undefined) return old;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-')), out = path.join(dir, 'a.gray');
  try {
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(projectDir(project), 'thumbs', thumb), '-frames:v', '1', '-vf', 'scale=9:8', '-pix_fmt', 'gray', '-c:v', 'rawvideo', '-f', 'image2', out]);
    const p = fs.readFileSync(out), mark = Array.from({length: 64}, (_, i) => { const at = Math.floor(i / 8) * 9 + (i % 8); return p[at]! > p[at + 1]! ? '1' : '0'; }).join('');
    marks.set(thumb, mark);
    return mark;
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
  }
}
const alike = (a: string, b: string) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n <= SAME; };

/* ───────── 고르기 ───────── */

const bigEnough = (m: Pick<Item, 'width' | 'height' | 'kind' | 'source'> & {file?: string | null}) => Math.max(m.width, m.height) >= LONG_SIDE || (m.source === 'nasa' && m.kind === 'clip' && !m.file);
const kindFits = (kind: Item['kind'], scene: Scene) => (kind === 'photo' && scene.media !== 'clip') || (kind === 'clip' && scene.media !== 'photo');

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}

/** 찾은 것을 장면 파일이 아닌 곳에 둘 때. 전후 비교가 쓴다 */
export type Desk = {scenes: () => Scene[]; save: (id: string, change: Partial<Scene>) => void};
export async function pickScenes(work: Work, ids: string[], sources: Source[], desk?: Desk): Promise<void> {
  const {project} = work, broken = new AbortController(), signal = AbortSignal.any([work.signal, broken.signal]);
  const {board} = viewOf(partsOf(readProject(project))), numberOf = (id: string) => board.findIndex((b) => b.id === id) + 1, real = () => readPart(project, 'scenes').scenes, all = desk?.scenes ?? real, library = () => readPart(project, 'media').media;
  const sceneOf = new Map(all().map((s) => [s.id, s])), todo = ids.flatMap((id) => sceneOf.get(id) ?? []);
  /** 다른 장면이 쓰는 자료. 고르는 순간 여기에 넣어 함께 도는 쪽이 같은 것을 고르지 못하게 한다 */
  const taken = new Set(all().filter((s) => !ids.includes(s.id)).flatMap((s) => [s.pick, s.insert?.media ?? null]).filter((x) => x !== null));
  /** 숫자 뒤에 깐 사진도 쓰고 있는 것이다 */
  const backOf = (id: string | null) => { const drawn = library().find((m) => m.id === id)?.drawn; return drawn && 'back' in drawn ? drawn.back : null; };
  for (const id of [...taken]) { const back = backOf(id); if (back) taken.add(back); }
  /** 비교할 때는 어느 장면을 바꿀지 아직 모른다. 지금 쓰는 자료는 그 장면만 다시 고를 수 있다 */
  const held = new Map(desk ? real().flatMap((s) => [s.pick, backOf(s.pick)].flatMap((id) => (id ? [[id, s.id] as const] : []))) : []), used = (id: string, scene: Scene) => taken.has(id) || (held.has(id) && held.get(id) !== scene.id);
  /** 고른 사진 위에 숫자를 얹을 장면 */
  const numbers = new Map<string, NonNullable<ReturnType<typeof planDrawn>>>();
  /** 그려서 만들 장면. 앞 장면부터 정하고, 열 장면에 하나를 넘으면 사진을 찾는다. 이어 쓰는 장면은 하나로 센다 */
  const plans = new Map<string, NonNullable<ReturnType<typeof planDrawn>>>(), most = mostOf(all().length), others = all().filter((s) => !ids.includes(s.id)), drawnNow = new Set(others.flatMap((s) => [s.pick, s.insert?.media]).filter((id) => library().some((m) => m.id === id && m.drawn))).size;
  let marked = others.filter((s) => s.mark?.media === s.pick && s.mark).length;
  for (const scene of todo) { if (drawnNow + plans.size >= most) break; const plan = scene.method === 'draw' ? planDrawn(scene.draw, readPart(project, 'research')) : null; if (plan) plans.set(scene.id, plan); }
  const seen = new Map<string, Candidate[]>(todo.map((s) => [s.id, []])), starts = new Map<string, number>(), clips = new Set<string>(), unsearched = new Set<string>();
  let done = 0, resting = 0;
  if (!desk) work.size?.(todo.length);
  const step = () => work.step(resting ? 'Pixabay 대기' : '자료 검색', board.length - todo.length + done, board.length);
  step();

  /** 고르는 사이에 이용자가 바꾼 장면은 건드리지 않는다 */
  const save = (scene: Scene, change: Partial<Scene>, text: string) => {
    if (desk) desk.save(scene.id, {candidates: seen.get(scene.id)!, ...change});
    else editPart(project, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => (s.id === scene.id && printPick(s) === printPick(scene) && !isLocked(s) ? {...s, candidates: seen.get(s.id)!, ...change} : s))}));
    done++;
    work.log(`${numberOf(scene.id)}번. ${text}`);
    step();
  };
  const choose = (scene: Scene, m: Item, sure: boolean, reason: string, focus: number[] | null = null, mark: Mark | null = null) =>
    save(scene, {pick: m.id, mark, first_pick: m.id, pick_by: 'ai', pick_from: printPick(scene), sure, reason, start: starts.get(`${scene.id} ${m.id}`) ?? 0, focus: focus && [focus[0]!, focus[1]!], reviewed: null},
      `${m.drawn ? {map: '지도를', document: '문서 화면을', number: '숫자 화면을'}[m.kind as 'map'] + ' 만들었습니다' : `${NAMES[m.source]}의 “${m.title.slice(0, 40)}” 자료를 골랐습니다`}${sure ? '' : '. 확인이 필요합니다'}`);

  async function gather(scene: Scene, round: number): Promise<Item[]> {
    const lists: Item[][] = [round ? [] : fromLibrary(scene, library()).slice(0, FROM_LIBRARY)];
    for (const {query, page} of ROUNDS[round]!) {
      const q = scene.queries[query];
      if (!q) continue;
      const source = sources.includes(q.source) ? q.source : sources[0];
      if (!source) continue;
      const {state, items} = await search(project, source, q.q, signal, {page, kind: scene.media, onRest: (on) => { if (source !== 'pixabay') return; resting += on ? 1 : -1; step(); }});
      if (state === 'busy' || state === 'failed') { unsearched.add(scene.id); work.log(`${numberOf(scene.id)}번. ${NAMES[source]}에서 “${q.q}” 검색을 하지 못했습니다`); }
      const good = items.filter((f: Found) => allowed({...f, allowed: false}) && bigEnough(f) && kindFits(f.kind, scene)).slice(0, CANDIDATES);
      await addFound(project, good, signal);
      const rows = library();
      lists.push(good.flatMap((f) => rows.find((m) => m.source === f.source && m.source_id === f.source_id) ?? []));
    }
    const out: Item[] = [], tried = new Set(seen.get(scene.id)!.map((c) => c.media)), known: string[] = [];
    for (const m of library()) if (used(m.id, scene) || tried.has(m.id)) { const mark = await markOf(project, m); if (mark) known.push(mark); }
    let film = 0;
    // 검색어마다 앞의 것부터 번갈아 넣는다
    for (const m of Array.from({length: CANDIDATES}, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat()) {
      if (out.length >= CANDIDATES) break;
      if (used(m.id, scene) || tried.has(m.id) || out.some((x) => x.id === m.id) || !allowed(m) || !bigEnough(m) || !kindFits(m.kind, scene) || (m.kind === 'clip' && film >= CLIPS[scene.media])) continue;
      const mark = await markOf(project, m);
      if (mark && known.some((k) => alike(k, mark))) continue;
      if (mark) known.push(mark);
      if (m.kind === 'clip') film++;
      out.push(m);
    }
    return out;
  }

  /** 후보를 보이고 고르게 한다. 고르지 못한 장면을 돌려준다 */
  async function judge(scenes: Scene[], round: number): Promise<Scene[]> {
    const groups: {scene: Scene; looks: Look[]}[] = [];
    for (const scene of scenes) {
      const looks: Look[] = [], seconds = board.find((b) => b.id === scene.id)?.seconds ?? 3;
      for (const found of await gather(scene, round)) {
        signal.throwIfAborted();
        let m: Item | null = found;
        if (found.kind === 'clip') {
          if (!found.file) clips.add(found.id);
          m = await receive(project, found.id, signal);
          if (!m || !bigEnough(m)) continue;
        }
        const look = await lookAt(project, m, seconds);
        if (look) { looks.push(look); starts.set(`${scene.id} ${m.id}`, look.start); }
      }
      groups.push({scene, looks: shuffle(looks)});
    }
    const shown = groups.filter((g) => g.looks.length), rest = groups.filter((g) => !g.looks.length).map((g) => g.scene);
    if (!shown.length) return rest;
    const label = (i: number) => String.fromCharCode(65 + i), rows = library(), text = (i: number) => board[i]?.text;
    const pictures = shown.flatMap(({scene, looks}) => looks.flatMap(({images}, i) => images.flatMap((data, n) => picture(`장면 ${scene.id} / 후보 ${label(i)}${images.length > 1 ? ` / ${PARTS[n]}` : ''}`, data))));
    const given = {scenes: shown.map(({scene: {id, text: said, shows, want, must_match, prefer, avoid}}) => { const at = numberOf(id) - 1; return {id, text: said, before: text(at - 1), after: text(at + 1), shows, want, must_match, prefer, avoid}; })};
    const about = {candidates: shown.flatMap(({scene, looks}) => looks.map(({id}, i) => { const m = rows.find((x) => x.id === id)!; return {scene: scene.id, label: label(i), kind: m.kind, title: m.title, description: m.description.slice(0, 500), date: m.date}; }))};
    const now = readProject(project), screen = now.format === 'long' ? '16:9 가로' : '9:16 세로';
    const {answer, failed} = await twice(
      (note) => ask('pick', [...pictures, {type: 'text', text: message({...given, screen, mood: now.brief?.tone.value, color: TONES[partsOf(now).edit.look.tone]}, about, `장면마다 후보를 하나 고르거나 없다고 답한다.${note}`)}], {project, signal}),
      (a) => checkPick(a, shown.map(({scene, looks}) => ({id: scene.id, want: scene.want, labels: looks.map((_, i) => label(i))}))),
    );
    for (const {scene, looks} of shown) {
      const got = answer.picks.find((p) => p.phrase_id === scene.id);
      // 답을 받지 못한 장면을 맞는 자료가 없다고 적지 않는다
      if (failed && !got) continue;
      const judged = (got?.candidates ?? []).flatMap((c) => { const look = looks[c.label.charCodeAt(0) - 65]; return look && c.label.length === 1 ? [{...c, media: look.id}] : []; });
      seen.get(scene.id)!.push(...judged.map(({media, relation, verdict, sees, problem}) => ({media, relation, verdict, sees, problem})));
      const fits = judged.filter((c) => c.verdict === 'fit' && c.problem === null && (scene.want !== 'real' || c.relation === 'real')), first = fits.find((c) => c.label === got?.choice);
      let chosen = false;
      // AI가 고른 것을 다른 장면이 먼저 썼거나 받지 못하면, 맞다고 한 다음 것을 쓴다
      for (const c of first ? [first, ...fits.filter((x) => x !== first)] : []) {
        if (used(c.media, scene)) continue;
        taken.add(c.media);
        const m = await receive(project, c.media, signal), twin = m?.sha256 && library().some((x) => x.id !== m.id && x.sha256 === m.sha256 && used(x.id, scene));
        if (!m?.file || twin) { taken.delete(c.media); continue; }
        const plan = m.kind === 'photo' ? numbers.get(scene.id) : undefined, made = plan && addDrawn(project, withBack(plan, m), readPart(project, 'research').materials, m), shown = made ? library().find((x) => x.id === made)! : m;
        const spot = made || c !== first || marked >= most ? null : checkedMark(got!.mark, m, {relation: c.relation, seconds: board.find((b) => b.id === scene.id)?.seconds ?? 0, people: scene.people});
        if (spot) marked++;
        choose(scene, shown, got!.sure, c === first ? got!.reason : `먼저 고른 자료를 쓸 수 없어 다음으로 맞는 것을 골랐습니다. ${c.sees}`, c === first ? got!.focus : null, spot);
        chosen = true;
        break;
      }
      if (!chosen) { rest.push(scene); noneWhy.set(scene.id, got?.choice === null ? got.reason : '맞는 자료를 다른 장면에서 이미 쓰고 있습니다'); }
    }
    if (failed && shown.some(({scene}) => !answer.picks.some((p) => p.phrase_id === scene.id))) throw failed;
    return rest;
  }
  const noneWhy = new Map<string, string>();

  async function group(scenes: Scene[]) {
    const find: Scene[] = [], research = readPart(project, 'research');
    for (const scene of scenes) {
      const plan = plans.get(scene.id);
      if (!plan) { find.push(scene); continue; }
      // 숫자는 관련 있는 실제 사진을 먼저 찾아 그 위에 얹는다
      if (plan.kind === 'number') { numbers.set(scene.id, plan); find.push({...scene, media: 'photo'}); continue; }
      const id = addDrawn(project, plan, research.materials);
      if (used(id, scene)) { find.push(scene); continue; }
      taken.add(id);
      choose(scene, library().find((m) => m.id === id)!, true, '자료 카드의 내용으로 직접 만들었습니다');
    }
    let rest = find;
    for (let round = 0; round < ROUNDS.length && rest.length; round++) rest = await judge(rest, round);
    for (const scene of rest) {
      const plan = numbers.get(scene.id);
      if (plan && !unsearched.has(scene.id)) {
        const id = addDrawn(project, plan, research.materials);
        if (!used(id, scene)) { taken.add(id); choose(scene, library().find((m) => m.id === id)!, false, '숫자 뒤에 깔 사진을 찾지 못해 바탕색 위에 만들었습니다'); continue; }
      }
      // 찾아보지 못한 곳이 있으면 없다고 정하지 않고 다음에 다시 찾는다
      const missed = unsearched.has(scene.id), none = noneWhy.get(scene.id) ?? '검색어를 바꿔 찾아도 조건에 맞는 자료가 없습니다';
      // 조건을 바꿔 다시 찾은 것이면 앞의 자료를 지우지 않고 확인할 장면으로 둔다
      if (scene.pick && !taken.has(scene.pick)) {
        taken.add(scene.pick);
        save(scene, {pick_from: missed ? scene.pick_from : printPick(scene), sure: false, reason: `새 조건에 맞는 자료를 찾지 못해 이전 자료를 두었습니다. ${none}`}, '새로 찾지 못해 이전 자료를 두었습니다. 확인이 필요합니다');
        continue;
      }
      save(scene, {pick: null, first_pick: null, pick_by: null, pick_from: missed ? null : printPick(scene), sure: false, reason: missed ? '' : none}, missed ? '찾아보지 못한 곳이 있어 남겨 두었습니다' : '맞는 자료를 찾지 못했습니다');
    }
  }

  const queue = Array.from({length: Math.ceil(todo.length / SCENES)}, (_, i) => todo.slice(i * SCENES, (i + 1) * SCENES));
  const worker = async () => { for (let next = queue.shift(); next; next = queue.shift()) { signal.throwIfAborted(); await group(next); } };
  try {
    // 한쪽이 실패하면 다른 쪽도 멈추고, 둘 다 끝난 뒤에 알린다
    const ends = await Promise.allSettled(Array.from({length: AT_ONCE}, () => worker().catch((e: unknown) => { broken.abort(); throw e; })));
    const errors = ends.flatMap((e) => (e.status === 'rejected' ? [e.reason as unknown] : []));
    if (errors.length) throw errors.find((e) => (e as Error).name !== 'AbortError') ?? errors[0];
  } finally {
    // 비교에 쓰는 클립은 바꿀 장면을 정한 뒤에 정리한다
    if (!desk) dropUnused(project, [...clips]);
  }
}

/** 장면 편집에서 고친 칸. 되돌리기도 이것으로 한다 */
export function patchScenes(project: string, changes: (ScenePatch & {id: string})[]) {
  const {media} = readPart(project, 'media'), byId = new Map(changes.map(({id, ...change}) => [id, change]));
  for (const id of changes.flatMap((c) => [c.pick, c.insert?.media])) {
    if (!id) continue;
    const m = media.find((x) => x.id === id);
    if (!m || !allowed(m) || (!m.file && !m.drawn)) throw new AppError('not_ready', '아직 쓸 수 없는 자료입니다', '자료를 다시 골라 주세요.');
  }
  for (const {mark} of changes) {
    const m = mark && media.find((x) => x.id === mark.media);
    if (mark && (!m || m.kind !== 'photo' || m.drawn || m.ai)) throw new AppError('not_ready', '이 자료에는 표시를 넣을 수 없습니다', '찾은 사진이나 내 사진에만 넣을 수 있습니다.');
  }
  const {scenes} = readPart(project, 'scenes');
  if ([...byId.keys()].some((id) => !scenes.some((s) => s.id === id))) throw new AppError('changed', '그 사이에 장면이 바뀌었습니다', '화면을 새로 고친 뒤 다시 시도해 주세요.');
  if (changes.some((c) => c.text !== undefined)) sayLines(project, new Map(changes.flatMap((c) => (c.text === undefined ? [] : [[c.id, c.text]]))));
  // 모양을 고치면 1.0의 영상도 장면과 전체를 나눠 적는다
  if (changes.some((c) => c.motion !== undefined || c.transition !== undefined || c.look !== undefined)) openEdit(project);
  editPart(project, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => { const {text: _, ...change} = byId.get(s.id) ?? {}; return {...s, ...change}; })}));
}

/** 장면의 대사를 고친다. 대본의 문장도 함께 바뀐다. 장면은 다시 나누지 않는다. 사실을 말하는 문장이면 그 문장만 사실 확인을 다시 받는다 */
function sayLines(project: string, texts: Map<string, string>) {
  const p = readProject(project), {script} = partsOf(p), confirmed = p.confirmed.script?.from === printScript(script.lines), said = new Map<string, string>();
  editPart(project, 'scenes', ({scenes}) => {
    const next = scenes.map((s) => (texts.has(s.id) ? {...s, text: `${texts.get(s.id)!.replace(/\s+/g, ' ')}${/\s$/.exec(s.text)?.[0] ?? ''}`} : s));
    for (const s of next) if (texts.has(s.id)) said.set(s.line_id, next.filter((x) => x.line_id === s.line_id).map((x) => x.text).join('').trim());
    return {scenes: next.map((s) => (said.has(s.line_id) ? {...s, from: print(said.get(s.line_id))} : s))};
  });
  const {lines} = saveLines(project, print(script.lines), script.lines.map((l) => { const text = said.get(l.id); return text === undefined ? l : {...l, text}; }));
  if (confirmed) patchProject(project, {confirmed: {...p.confirmed, script: {at: new Date().toISOString(), from: printScript(lines)}}});
}

/** 이용자가 고른 자료를 장면에 넣는다. 그 뒤로 AI가 바꾸지 않는다 */
export async function putMedia(project: string, sceneId: string, mediaId: string, /** 장면의 이 초부터 끝까지만 잠깐 보인다 */ at: number | undefined, signal: AbortSignal) {
  const scene = readPart(project, 'scenes').scenes.find((s) => s.id === sceneId), m = readPart(project, 'media').media.find((x) => x.id === mediaId);
  if (!scene || !m) throw new AppError('not_found', '없는 장면이나 자료입니다', '화면을 새로 고쳐 주세요.');
  if (!allowed(m)) throw new AppError('not_ready', '이용 조건을 확인하지 않은 자료입니다', '다른 자료를 골라 주세요.');
  const got = await receive(project, mediaId, signal, true);
  if (!got?.file && !got?.drawn) throw new AppError('not_ready', '이 자료를 받지 못했습니다', '다른 자료를 고르거나 잠시 뒤 다시 시도해 주세요.');
  editPart(project, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => (s.id !== sceneId ? s : at !== undefined ? {...s, insert: {media: mediaId, at}} : {...s, pick: mediaId, pick_by: 'user', pick_from: printPick(s), sure: true, reason: '직접 골랐습니다', start: 0, focus: null, mark: null, reviewed: null}))}));
}

/** 장면 편집에서 하는 검색. AI를 부르지 않고 찾은 그대로 보인다 */
export async function searchFor(project: string, q: string) {
  const {signal} = new AbortController(), asks = readAsks(project), space = readPart(project, 'research').searches.some((s) => s.source === 'nasa');
  const sources = sourcesOf(asks).filter((s) => asks.sources !== 'auto' || s !== 'nasa' || space);
  return Promise.all(sources.map(async (source) => {
    const {state, items} = await search(project, source, q, signal), good = items.filter((f) => bigEnough(f)).slice(0, CANDIDATES);
    await addFound(project, good, signal);
    const {media} = readPart(project, 'media');
    return {source, state, ids: good.flatMap((f) => media.find((m) => m.source === f.source && m.source_id === f.source_id)?.id ?? [])};
  }));
}

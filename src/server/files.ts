import {createHash, randomInt} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {editFromOld, FIRST_OLD, loosen, mergeLook, withLook} from '../look.ts';
import {isBasic, mergeEffects, mergeMusic} from '../sound.ts';
import {account, DATA, isOwner, own, ROOT, SERVER_MODE} from './account.ts';
import {dropScratch} from './scratch.ts';
import {hasVault, seal, unseal} from './vault.ts';
import {Before, Asks, Edit, FilmFile, FIRST_SETTINGS, ImageName, Job, LENGTHS, Library, Makes, Media, OldTemplate, Project, ProjectId, Research, Reviews, Scenes, Script, Settings, Sounds, Trials, VERSION, VoiceTakes,
  type EditPatches, type Format, type Look, type LookPatch, type SceneLookPatch, type Template} from '../schema.ts';

export {DATA, ROOT, SERVER_MODE};
/** 지금 사람의 것. 부를 때마다 찾는다. 모듈을 읽을 때 정해 두면 모두가 한 사람의 폴더를 쓴다 */
export const projectsHome = () => path.join(account().dir, 'projects');
const trashHome = () => path.join(account().dir, 'trash');
/** 만드는 중인 것. 이름을 아무렇게나 지어 함께 쓴다. 켤 때 비운다 */
export const TEMP = path.join(DATA, 'temp');
/** 지우는 중인 것. 여기로 옮기는 순간부터 아무도 열 수 없고, 지우다 꺼지면 다음에 켤 때 마저 지운다 */
export const LEAVING = path.join(DATA, 'leaving');

/* ───────── 오류 ───────── */

const STATUS = {
  bad_input: 400, signed_out: 401, wrong_password: 401, blocked: 403, /** 나이와 약관을 확인하기 전이다(legal.ts) */ confirm_first: 403, not_found: 404, busy: 409, changed: 409, not_ready: 409, newer_version: 409, too_large: 413, bad_file: 415,
  /** 회원의 한도(limits.ts) */ limit: 409, /** 그리던 창이 떠나 작업을 쉰다(visitor.ts) */ resting: 409, /** 예시 영상은 볼 수만 있다 */ read_only: 403, /** 음성 회사에 목소리가 남아 계정을 지우지 못했다 */ voice_left: 409,
  claude_limit: 429, ai_limit: 429, too_many: 429, pay: 402, source_limit: 429, /** 화면은 5xx면 잠시 뒤 다시 보낸다(rooms.ts) */ crowded: 503, broken: 500,
} as const;
export type ErrorCode = keyof typeof STATUS;

/** 화면에 그대로 보이는 오류. 무슨 일인지(message)와 다음에 할 일(next)을 담는다 */
export class AppError extends Error {
  code: ErrorCode;
  next: string;
  /** 사용량이 다시 차오르는 때 */
  resetsAt: string | null;
  constructor(code: ErrorCode, message: string, next: string, resetsAt: string | null = null) {
    super(message);
    this.code = code;
    this.next = next;
    this.resetsAt = resetsAt;
  }
  get status() { return STATUS[this.code]; }
  get body() { return {code: this.code, message: this.message, next: this.next}; }
}

/** 디스크가 가득 차서 난 오류인가. ffmpeg는 글로만 알린다 */
export const isFull = (e: unknown): boolean => e === FULL || (e instanceof Error && ((e as NodeJS.ErrnoException).code === 'ENOSPC' || /ENOSPC|no space left on device/i.test(e.message) || isFull(e.cause)));
export const FULL = new AppError('broken', '디스크에 빈 공간이 없습니다', '필요 없는 파일을 지운 뒤 다시 시도해 주세요.');

/* ───────── 읽기와 쓰기 ───────── */

/** 윈도에서는 백신이나 탐색기가 파일을 잠깐 잡고 있으면 이름 바꾸기가 막힌다. 쉬었다 다시 한다 */
export function rename(from: string, to: string) {
  for (let wait = 5; ; wait *= 2) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (wait > 700 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

/** 쓰다 멈춰도 반쪽 파일이 남지 않게 임시 파일에 쓰고 이름을 바꾼다. 읽고 고치고 쓰는 동안 다른 요청이 끼어들지 못하게 기다리지 않는 함수를 쓴다 */
export function writeText(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  try {
    fs.writeFileSync(`${file}.part`, text, {flush: true});
  } catch (e) {
    fs.rmSync(`${file}.part`, {force: true});
    throw e;
  }
  rename(`${file}.part`, file);
}
export const writeJson = (file: string, data: unknown) => writeText(file, JSON.stringify(data, null, 2) + '\n');

/** 저장한 파일을 읽는다. 없으면 null. 더 새로운 버전의 파일은 열지 않아 덮어쓰는 일도 없다 */
export function readSaved<T extends z.ZodType>(file: string, shape: T): z.infer<T> | null {
  if (!fs.existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new AppError('broken', `${path.basename(file)} 파일을 읽을 수 없습니다`, '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  }
  const version = z.object({v: z.number()}).safeParse(data);
  if (version.success && version.data.v > VERSION) throw new AppError('newer_version', '더 새로운 버전에서 만든 영상입니다', '이 사이트를 최신 버전으로 바꾼 뒤 열어 주세요.');
  const parsed = shape.safeParse(data);
  if (!parsed.success) {
    console.error(`${file}\n${z.prettifyError(parsed.error)}`);
    throw new AppError('broken', `${path.basename(file)} 파일의 내용이 올바르지 않습니다`, '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  }
  return parsed.data;
}

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
/** 만들 때 본 것의 지문. 무엇을 넣는지는 docs/11의 "다시 확인" 표를 따른다 */
export const print = (...parts: unknown[]) => sha256(JSON.stringify(parts)).slice(0, 16);

/** 윈도에서 쓸 수 있는 파일과 폴더의 이름. 길면 most자에서 자르고, 윈도가 지우는 끝의 점과 빈칸, 쓰지 못하는 이름(CON 등)을 막는다. words면 낱말 사이에서 자른다 */
export function safeName(text: string, most: number, words = false) {
  // 이모지 하나가 두 칸을 쓰므로 글자로 나눠 센다
  const all = [...text.toWellFormed().replace(/[\\/:*?"<>|\u0000-\u001f\ufffd]/g, ' ').replace(/\s+/g, ' ').trim()], cut = all.length > most && words ? all.lastIndexOf(' ', most) : -1;
  const name = all.slice(0, cut > 0 ? cut : most).join('').replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `_${name}` : name;
}

/* ───────── 영상 폴더 ───────── */

const now = () => new Date().toISOString();
const isFolder = (dir: string) => fs.statSync(dir, {throwIfNoEntry: false})?.isDirectory() ?? false;
/** 우리가 만든 영상 폴더만. 시험 영상처럼 이름이 다른 폴더는 보지 않고 손대지 않는다 */
const foldersIn = (dir: string) => (isFolder(dir) ? fs.readdirSync(dir, {withFileTypes: true}).filter((f) => f.isDirectory() && ProjectId.safeParse(f.name).success).map((f) => f.name) : []);

/** 영상 폴더의 자리. 번호의 모양이 다르거나 폴더가 없으면 오류다 */
export function projectDir(id: string) {
  const home = projectsHome(), dir = path.join(home, ProjectId.safeParse(id).success ? id : '');
  if (dir === home || !isFolder(dir)) throw new AppError('not_found', '프로젝트 폴더를 찾을 수 없습니다', SERVER_MODE ? '화면을 새로 고쳐 “내 영상”에 있는지 확인해 주세요.' : '폴더를 옮겼다면 data\\projects 안으로 되돌려 주세요.');
  undoHalf(dir);
  return dir;
}
/** 여러 파일을 함께 바꾸는 동안만 있는 파일. 바꾸기 전의 글이 들어 있다 */
const HALF = 'saving.json', Half = z.record(z.string().regex(/^[a-z]+\.json$/), z.string().nullable());
/** 여러 파일을 모두 바꾸거나 하나도 바꾸지 않는다. 쓰다 꺼지면 다음에 이 영상을 열 때 앞의 것으로 돌아간다 */
function writeTogether(dir: string, files: Record<string, unknown>) {
  const half = path.join(dir, HALF), read = (name: string) => { const file = path.join(dir, name); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null; };
  writeJson(half, Object.fromEntries(Object.keys(files).map((name) => [name, read(name)])) satisfies z.infer<typeof Half>);
  try {
    for (const [name, data] of Object.entries(files)) writeJson(path.join(dir, name), data);
    // 이 이름이 없어지는 순간이 저장이 끝난 때다
    rename(half, `${half}.part`);
  } catch (e) {
    try { undoHalf(dir); } catch (again) { console.error(again); }
    throw e;
  }
  try { fs.rmSync(`${half}.part`, {force: true}); } catch { /* 다음 저장이 덮는다 */ }
}
function undoHalf(dir: string) {
  const half = path.join(dir, HALF);
  if (!fs.existsSync(half)) return;
  for (const [name, text] of Object.entries(Half.parse(JSON.parse(fs.readFileSync(half, 'utf8'))))) { if (text === null) fs.rmSync(path.join(dir, name), {force: true}); else writeText(path.join(dir, name), text); }
  rename(half, `${half}.part`);
  fs.rmSync(`${half}.part`, {force: true});
}

export function readProject(id: string): Project {
  const project = readSaved(path.join(projectDir(id), 'project.json'), Project);
  if (!project) throw new AppError('broken', 'project.json 파일이 없습니다', '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  return project;
}
/** 디스크가 가득 차 쓰지 못한 작업의 상태. 이것이 없으면 실패한 작업이 계속 도는 것으로 보인다 */
const unsaved = new Map<string, Job>();
export const readJob = (id: string) => unsaved.get(own(id)) ?? readSaved(path.join(projectDir(id), 'job.json'), Job);
export function writeJob(id: string, job: Job) {
  try {
    writeJson(path.join(projectDir(id), 'job.json'), job);
    unsaved.delete(own(id));
  } catch (e) {
    if (!isFull(e)) throw e;
    unsaved.set(own(id), structuredClone(job));
  }
}
/** 마지막으로 만든 영상의 기록. 영상 파일이 없으면 만든 적이 없는 것이다 */
export const readFilm = (id: string) => (fs.existsSync(path.join(projectDir(id), 'render/film.mp4')) ? readSaved(path.join(projectDir(id), 'render/film.json'), FilmFile) : null);
/** 영상 한 편의 나머지 자료. 파일이 없으면 빈 것으로 시작한다 */
const PARTS = {research: Research, script: Script, asks: Asks, scenes: Scenes, media: Media, voice: VoiceTakes, reviews: Reviews, sounds: Sounds, makes: Makes, trials: Trials};
type Parts = {[K in keyof typeof PARTS]: z.infer<(typeof PARTS)[K]>};
const EMPTY: Parts = {
  research: {v: VERSION, from: null, status: 'ok', premise: null, parts: null, conflicts: [], pages: [], searches: [], materials: [], last_card: 0, directions: [], missing: [], notes: []},
  script: {v: VERSION, titles: [], promise: '', outline_from: null, from: null, sections: [], template: null, lines: [], last_line: 0, missing: [], notes: []},
  asks: {v: VERSION, sources: 'auto', reference_ok: false, keep_picked: true, asks: [], questions: [], old: []},
  scenes: {v: VERSION, scenes: []}, media: {v: VERSION, media: []}, voice: {v: VERSION, lines: []}, reviews: {v: VERSION, script: null, scenes: null, facts: []}, sounds: {v: VERSION, sounds: [], last_sound: 0}, makes: {v: VERSION, makes: []}, trials: {v: VERSION, from: null, scenes: [], undo: [], got: []},
};
const readPartIn = <K extends keyof Parts>(dir: string, name: K) => (readSaved(path.join(dir, `${name}.json`), PARTS[name]) ?? structuredClone(EMPTY[name])) as Parts[K];
export const readPart = <K extends keyof Parts>(id: string, name: K) => readPartIn(projectDir(id), name);
/** 읽고 고치고 쓰기를 한 번에 끝낸다. 그 사이에 다른 요청이 끼어들지 못한다 */
export function editPart<K extends keyof Parts>(id: string, name: K, change: (old: Parts[K]) => Partial<Parts[K]>): Parts[K] {
  const old = readPart(id, name), next = PARTS[name].parse({...old, ...change(old)}) as Parts[K];
  writeJson(path.join(projectDir(id), `${name}.json`), next);
  return next;
}
const beforeNow = (id: string): Before => {
  const {title, confirmed} = readProject(id);
  return {v: VERSION, title, confirmed: confirmed.script, script: readPart(id, 'script'), scenes: readPart(id, 'scenes'), voice: readPart(id, 'voice'), reviews: readPart(id, 'reviews'), edited: hasEdit(projectDir(id)), heard: heardOf(readEdit(id).edit), asks: asksNow(id), made: madeNow(id)};
};
const heardOf = ({music, effects}: Edit) => ({music: music.map(({id, sections}) => ({id, sections})), effects});
/**
 * 대본이나 구성을 새로 쓰면 새 장면과 구간이 앞의 것과 같은 번호를 쓴다. 관계없는 곳에서 소리가 나지 않게 대본이면 효과음을, 구성이면 음악의 고른 구간을 비운다.
 * 모든 구간에 나오던 곡은 그대로 둔다. old를 주면 그 대본과 함께 남긴 것으로 맞춘다
 */
export function resetHeard(id: string, what: ('effects' | 'sections')[], old: Before['heard'] = null) {
  const {edit} = readEdit(id), effects = !what.includes('effects') ? edit.effects : old?.effects ?? [], music = !what.includes('sections') ? edit.music : edit.music.map((m) => { const was = old?.music.find((x) => x.id === m.id); return {...m, sections: was ? was.sections : m.sections && []}; });
  // 바뀔 것이 없으면 1.0의 파일을 나눠 적지 않는다
  if (print(edit.music, edit.effects) === print(music, effects)) return;
  writeJson(path.join(projectDir(id), 'edit.json'), {...openEdit(id), music, effects} satisfies Edit);
}
const asksNow = (id: string): Before['asks'] => { const {asks, questions, old} = readPart(id, 'asks'); return {asks, questions, old}; };
const madeNow = (id: string): Before['made'] => Object.fromEntries([...readPart(id, 'media').media.flatMap((m) => (m.ai?.scene ? [[m.id, m.ai.scene]] : [])), ...readPart(id, 'makes').makes.flatMap((m) => (m.scene ? [[m.id, m.scene]] : []))]);
const SCOPE = {phrase: 'scenes', section: 'sections'} as const;
/**
 * 새 장면과 구간이 앞의 것과 같은 번호를 쓰므로 자료 요청과 AI로 만든 것도 떼어 놓는다. 적은 글은 지우지 않고 "이전 대본의 요청"으로 옮긴다. 영상 전체 요청은 그대로 둔다.
 * old를 주면 그 대본의 자리로 돌려놓는다. keepBefore나 writeBefore로 앞의 것을 남긴 뒤에 부른다
 */
export function resetAsks(id: string, what: ('scenes' | 'sections')[], old?: Before) {
  const now = readPart(id, 'asks'), was = readBefore(id), gone = (a: Asks['asks'][number]) => a.scope !== 'video' && what.includes(SCOPE[a.scope]);
  let n = now.old.reduce((most, o) => Math.max(most, Number(o.id.slice(1))), 0);
  const placeOf = (a: Asks['asks'][number]) => (a.scope === 'phrase' ? was?.scenes.scenes.find((s) => s.id === a.target)?.text : was?.script.sections.find((s) => s.id === a.target)?.name) ?? '';
  // 어느 장면에 걸리는지까지 정리해 둔 영상 전체 요청은 새 장면으로 다시 정리해야 한다
  const video = now.asks.filter((a) => a.scope === 'video').map((a) => { const same = old?.asks?.asks.find((x) => x.scope === 'video' && x.raw === a.raw && x.exclude === a.exclude && x.must === a.must); return same ?? (what.includes('scenes') && a.refined?.affects.length ? {...a, refined: null} : a); });
  // 지금의 영상 전체 요청에는 지금의 질문과 답이 붙는다. 번호가 겹치면 새로 붙인다
  const kept = new Set(video.filter((a) => !old?.asks?.asks.includes(a)).map((a) => a.id)), before = (old?.asks?.questions ?? []).filter((q) => !kept.has(q.ask_id));
  let last = [...before, ...now.questions].reduce((most, q) => Math.max(most, Number(q.id.slice(1)) || 0), 0);
  const mine = now.questions.filter((q) => kept.has(q.ask_id)).map((q) => (before.some((x) => x.id === q.id) ? {...q, id: `q${++last}`} : q));
  const next = old?.asks
    ? {asks: [...video, ...old.asks.asks.filter((a) => a.scope !== 'video')], questions: [...before, ...mine], old: old.asks.old}
    : {asks: [...video, ...now.asks.filter((a) => a.scope !== 'video' && !gone(a))], questions: now.questions, old: [...now.old, ...now.asks.filter(gone).map((a) => ({id: `o${++n}`, scope: a.scope as 'phrase' | 'section', place: placeOf(a), raw: a.raw, exclude: a.exclude, must: a.must}))]};
  const asks = {...next, questions: next.questions.filter((q) => next.asks.some((a) => a.id === q.ask_id && a.refined))};
  if (print(asks.asks, asks.questions, asks.old) !== print(now.asks, now.questions, now.old)) editPart(id, 'asks', () => asks);
  if (!what.includes('scenes')) return;
  const of = (x: string) => old?.made[x] ?? null, {media} = readPart(id, 'media'), {makes} = readPart(id, 'makes');
  if (media.some((m) => m.ai && m.ai.scene !== of(m.id))) editPart(id, 'media', () => ({media: media.map((m) => (m.ai ? {...m, ai: {...m.ai, scene: of(m.id)}} : m))}));
  if (makes.some((m) => m.scene !== of(m.id))) editPart(id, 'makes', () => ({makes: makes.map((m) => ({...m, scene: of(m.id)}))}));
}
const writeBefore = (id: string, before: Before) => writeJson(path.join(projectDir(id), 'history', `before-${now().replace(/[:.]/g, '-')}.json`), before);
/** 대본을 통째로 바꾸기 전의 것을 남긴다 */
export function keepBefore(id: string) {
  const before = beforeNow(id), last = readBefore(id);
  // 구성만 새로 만든 뒤에 대본을 쓰면 구성을 바꾸기 전으로 되돌아가야 한다
  if (last && print(last.script.lines, last.voice.lines) === print(before.script.lines, before.voice.lines)) {
    // 그 뒤에 고친 장면과 효과음은 함께 남긴다
    writeJson(path.join(projectDir(id), 'history', lastBefore(id)!), {...last, scenes: before.scenes, edited: before.edited, heard: {music: last.heard?.music ?? [], effects: before.heard!.effects}, made: before.made,
      asks: last.asks && {asks: [...before.asks!.asks.filter((a) => a.scope !== 'section'), ...last.asks.asks.filter((a) => a.scope === 'section')], questions: [...before.asks!.questions, ...last.asks.questions.filter((q) => !before.asks!.questions.some((x) => x.id === q.id))], old: last.asks.old}} satisfies Before);
    return;
  }
  writeBefore(id, before);
}
/** 앞의 것과 맞바꾼다 */
export function swapBefore(id: string) {
  const old = readBefore(id);
  if (!old) throw new AppError('not_found', '이전 대본이 없습니다', '지금 대본은 그대로 있습니다.');
  writeBefore(id, beforeNow(id));
  // 지운 음성 파일은 되돌릴 수 없다
  const dir = path.join(projectDir(id), 'voice'), here = (file: string) => fs.existsSync(path.join(dir, file));
  const voice = old.voice.lines.map((v) => ({...v, takes: v.takes.filter((t) => here(t.file))})).filter((v) => here(v.out.file) && v.takes.some((t) => t.id === v.take));
  editPart(id, 'script', () => old.script);
  // 모양을 나눠 적기 전의 장면에는 영상 전체의 값이 베껴져 있다
  editPart(id, 'scenes', () => (hasEdit(projectDir(id)) && !old.edited ? {scenes: loosen(old.scenes.scenes, oldEdit(id).look)} : old.scenes));
  editPart(id, 'voice', () => ({lines: voice}));
  editPart(id, 'reviews', () => old.reviews);
  resetHeard(id, ['effects', 'sections'], old.heard);
  resetAsks(id, ['scenes', 'sections'], old);
  patchProject(id, {title: old.title, confirmed: {...readProject(id).confirmed, script: old.confirmed}});
}

/** 가장 나중에 남겨 둔 것의 이름. 바뀌었으면 대본이 통째로 바뀐 것이다 */
export function lastBefore(id: string) {
  const dir = path.join(projectDir(id), 'history');
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.startsWith('before-')).sort().at(-1) ?? null;
}
export function readBefore(id: string) {
  const last = lastBefore(id);
  return last ? readSaved(path.join(projectDir(id), 'history', last), Before) : null;
}

/**
 * 1.0에서 신문(paper), 옆 자막(side) 배치로 만든 영상인지. 이 배치는 없어져 열 때는 꽉 찬 화면이 되지만,
 * 이용자가 고친 것은 아니므로 완성한 영상을 "수정함"으로 보지 않으려고 원래 값을 읽는다
 */
export function droppedLayout(id: string): 'paper' | 'side' | null {
  try {
    const {layout} = JSON.parse(fs.readFileSync(path.join(projectDir(id), 'template.json'), 'utf8')) as {layout?: unknown};
    return layout === 'paper' || layout === 'side' ? layout : null;
  } catch { return null; }
}

/* ───────── 영상의 모양 ───────── */

const hasEdit = (dir: string) => fs.existsSync(path.join(dir, 'edit.json'));
const editIn = (dir: string, project: Project, scenes: Scenes['scenes']): Edit => readSaved(path.join(dir, 'edit.json'), Edit) ?? editFromOld(readSaved(path.join(dir, 'template.json'), OldTemplate) ?? FIRST_OLD, project.style.name, scenes);
/** edit.json이 없던 때의 모양 */
const oldEdit = (id: string) => editFromOld(readSaved(path.join(projectDir(id), 'template.json'), OldTemplate) ?? FIRST_OLD, readProject(id).style.name, []);
/** 영상의 모양과, 전체를 따르는 칸을 비운 장면. 1.0의 영상은 계산만 하고 파일을 고치지 않는다 */
export function readEdit(id: string): {edit: Edit; scenes: Scenes} {
  const dir = projectDir(id), saved = readPart(id, 'scenes'), edit = editIn(dir, readProject(id), saved.scenes);
  return {edit, scenes: hasEdit(dir) ? saved : {...saved, scenes: loosen(saved.scenes, edit.look)}};
}
/**
 * 모양을 처음 고칠 때 한 번. 1.0의 파일을 history에 남기고, 장면과 전체로 나눠 적는다.
 * 그 사이에 꺼지면 장면이 베낀 값을 그대로 가지고 있어 화면이 달라지지 않는다
 */
export function openEdit(id: string): Edit {
  const dir = projectDir(id), {edit, scenes} = readEdit(id);
  if (hasEdit(dir)) return edit;
  const to = path.join(dir, 'history', `1.0-${now().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(to, {recursive: true});
  for (const name of ['project.json', 'scenes.json', 'template.json']) if (fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(dir, name), path.join(to, name));
  writeJson(path.join(dir, 'edit.json'), edit);
  if (scenes.scenes.length) writeJson(path.join(dir, 'scenes.json'), scenes);
  return edit;
}
/** 로고와 자막 배경 이미지의 자리. 이름의 모양이 다르거나 없으면 오류다 */
export function imageFile(name: string, dir: string) {
  const file = path.join(dir, ImageName.safeParse(name).success ? name : '없음');
  if (!fs.existsSync(file)) throw new AppError('not_found', '이미지를 찾을 수 없습니다', '이미지를 다시 넣어 주세요.');
  return file;
}
export const imagesOf = ({logo, caption}: Look) => [logo.kind === 'image' ? logo.file : null, caption.back.kind === 'image' ? caption.back.file : null].filter((x) => x !== null);
/** 쓰지 않는 로고의 이름이 남아 있어도 파일이 없으면 지운다. 1.0에서는 로고를 바꾸면 앞의 파일을 지웠다 */
export function copyImages(look: Look, from: string, to: string): Look {
  const has = (name: string | null) => name !== null && fs.existsSync(path.join(from, name)), {logo, caption} = look;
  for (const name of new Set([logo.file, caption.back.file])) if (name && has(name) && !fs.existsSync(path.join(to, name))) { fs.mkdirSync(to, {recursive: true}); fs.copyFileSync(path.join(from, name), path.join(to, name)); }
  return {
    ...look, logo: has(logo.file) ? logo : {...logo, file: null, kind: logo.kind === 'image' ? 'none' : logo.kind},
    caption: {...caption, back: has(caption.back.file) ? caption.back : {...caption.back, file: null, kind: caption.back.kind === 'image' ? 'none' : caption.back.kind}},
  };
}
export type EditChange = Partial<Pick<Edit, 'template' | 'base'>> & {
  /** 바뀐 칸만. 나머지는 저장한 값이 남는다 */ look?: LookPatch; pace_seconds?: number | null;
  scenes?: ({id: string; look?: SceneLookPatch | null} & Partial<Pick<Scenes['scenes'][number], 'motion' | 'transition' | 'shift'>>)[]; gaps?: {id: string; gap: number | null; /** 쉬는 자리로 늘리기 전의 간격 */ was?: number}[];
} & /** 음악과 효과음도 바뀐 것만 */ EditPatches;
/**
 * 영상과 장면의 모양을 고친다. 되돌리기도 같은 길로 온다. 이미지는 먼저 넣은 것이어야 한다.
 * 모두 검사한 뒤에 쓰기 시작하고, 파일 여럿은 함께 바뀐다. 전체의 값과 "이 장면은 그대로"가 다른 파일에 있어 하나만 바뀌면 뺀 장면이 달라진다
 */
export function saveEdit(id: string, {scenes: rows = [], gaps = [], pace_seconds, look: part, music, effects, ...rest}: EditChange) {
  const dir = projectDir(id), {edit, scenes} = readEdit(id), project = readProject(id), script = readPart(id, 'script'), look = part && mergeLook(edit.look, part), songs = music && mergeMusic(edit.music, music), hits = effects && mergeEffects(edit.effects, effects);
  if (rows.some((r) => !scenes.scenes.some((s) => s.id === r.id)) || gaps.some((g) => !script.lines.some((l) => l.id === g.id))) throw new AppError('changed', '그 사이에 장면이나 대사가 바뀌었습니다', '화면을 새로 고친 뒤 다시 시도해 주세요.');
  if (songs || hits) {
    // 표가 깨졌어도 빼는 것은 된다
    const sounds = [...(music ?? []), ...(effects ?? [])].some((x) => x.row) ? readPart(id, 'sounds').sounds : [], has = (kind: string, sound: string) => sounds.some((s) => s.id === sound && s.kind === kind);
    // 넣거나 바꾸는 것만 본다. 파일이 없어진 다른 소리가 있어도 고칠 수 있어야 한다
    if (songs?.missing || hits?.missing || music?.some((m) => m.row && !has('music', m.id)) || effects?.some((x) => x.row && ((x.row.sound && !isBasic(x.row.sound) && !has('effect', x.row.sound)) || !scenes.scenes.some((s) => s.id === x.scene)))) throw new AppError('changed', '그 사이에 장면이나 소리가 바뀌었습니다', '화면을 새로 고친 뒤 다시 시도해 주세요.');
  }
  if (look) {
    if ((look.logo.kind === 'image' && !look.logo.file) || (look.caption.back.kind === 'image' && !look.caption.back.file)) throw new AppError('bad_input', '이미지가 없습니다', '이미지를 먼저 넣어 주세요.');
    for (const name of imagesOf(look)) imageFile(name, dir);
  }
  const files = {
    'project.json': Project.parse({...project, ...(pace_seconds !== undefined && {pace_seconds}), updated: now()}),
    ...((look || songs || hits || Object.keys(rest).length) && {'edit.json': Edit.parse({...edit, ...rest, ...(look && {look}), ...(songs && {music: songs.next}), ...(hits && {effects: hits.next})})}),
    ...(rows.length && {'scenes.json': Scenes.parse({...scenes, scenes: scenes.scenes.map((s) => { const row = rows.find((r) => r.id === s.id); return row ? {...s, ...row, look: row.look === undefined ? s.look : row.look && withLook(s.look, row.look)} : s; })})}),
    ...(gaps.length && {'script.json': Script.parse({...script, lines: script.lines.map((l) => { const g = gaps.find((x) => x.id === l.id); if (!g) return l; const {gap_was: _, ...line} = l; return {...line, gap: g.gap, ...(g.was !== undefined && {gap_was: g.was})}; })})}),
  };
  // 1.0의 영상은 여기서 처음 나눠 적는다. 화면은 달라지지 않는다
  if ('edit.json' in files || rows.length) openEdit(id);
  writeTogether(dir, files);
}

export const listProjects = () => foldersIn(projectsHome());
export const titleFrom = (topic: string) => topic.trim().slice(0, 100).trim() || '새 영상';

export function newId() {
  const d = new Date(), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  for (;;) {
    const id = `${day}-${Array.from({length: 4}, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('')}`;
    if (![projectsHome(), trashHome(), TEMP].some((dir) => fs.existsSync(path.join(dir, id)))) return id;
  }
}

/** 만들다 꺼져도 반쪽 폴더가 목록에 나오지 않게 temp에서 다 만든 뒤 옮긴다 */
export function moveIn(id: string) {
  const home = projectsHome();
  fs.mkdirSync(home, {recursive: true});
  rename(path.join(TEMP, id), path.join(home, id));
}

/** 모양은 템플릿에서 베낀다. 나중에 템플릿을 고치거나 지워도 이 영상은 그대로다 */
export function createProject(topic: string, format: Format, template: Template, images: string): Project {
  const id = newId(), at = now(), dir = path.join(TEMP, id);
  const project: Project = {
    v: VERSION, id, created: at, updated: at, title: titleFrom(topic), topic: topic.trim(), detail: '',
    original: null, understood: null, suggestions: [], ideas: [], brief: null, format, target_seconds: LENGTHS[format][0]!, style: {name: 'story', pace: 'mid'}, pace_seconds: template.pace_seconds,
    direction: null, reference: null, pasted: false, origin: null, voice: readSettings().voice, confirmed: {script: null, asks: null, watched: null}, publish: null, chapters: null, thumbnail: null,
  };
  writeJson(path.join(dir, 'project.json'), project);
  const look = copyImages(template.look, images, dir);
  writeJson(path.join(dir, 'edit.json'), {v: VERSION, template: {id: template.id, name: template.name}, base: look, look, first: FIRST_OLD.transition, music: [], effects: []} satisfies Edit);
  moveIn(id);
  return project;
}

export function patchProject(id: string, patch: Partial<Omit<Project, 'v' | 'id' | 'created' | 'updated'>>): Project {
  const old = readProject(id), next: Project = {...old, ...patch, updated: now()};
  if (patch.topic !== undefined && patch.title === undefined && old.title === titleFrom(old.topic)) next.title = titleFrom(patch.topic);
  if (patch.format && patch.target_seconds === undefined && !LENGTHS[patch.format].includes(next.target_seconds)) next.target_seconds = LENGTHS[patch.format][0]!;
  const parsed = Project.safeParse(next);
  if (!parsed.success) throw new AppError('bad_input', parsed.error.issues[0]!.message, '입력한 내용을 확인해 주세요.');
  writeJson(path.join(projectDir(id), 'project.json'), parsed.data);
  return parsed.data;
}

/** 완성한 것을 모아 두는 폴더와 그 목록. 언제든 다시 모을 수 있어 복사본 영상에는 담지 않는다 */
export const KEEP = '완성본', KEPT = 'kept.json';
/** 음원을 받고 푸는 동안의 파일 */
const HALF_SOUND = /^[0-9a-f]{16}\.(part(\.\w+)?|out\.wav)$/;
export const copyProject = (id: string) => copyFrom(projectDir(id), readProject(id), `${readProject(id).title.slice(0, 96)} 복사본`);
/** from 폴더의 영상을 지금 사람의 새 영상으로 베낀다 */
export async function copyFrom(from: string, old: Project, title: string): Promise<Project> {
  const copy = newId(), dir = path.join(TEMP, copy), at = now();
  const project: Project = {...old, id: copy, created: at, updated: at, title};
  try {
    const skip = [path.join(from, KEEP), path.join(from, 'render', KEPT), path.join(from, HALF)];
    await fs.promises.cp(from, dir, {recursive: true, filter: (file) => !skip.includes(path.resolve(file)) && !HALF_SOUND.test(path.basename(file))});
    writeJson(path.join(dir, 'project.json'), project);
    // 만드는 중인 AI 작업은 원래 영상의 것이다. 사본에서 또 받으면 사용량이 두 번 세진다
    const {makes} = readPartIn(dir, 'makes');
    if (makes.length) writeJson(path.join(dir, 'makes.json'), {v: VERSION, makes: makes.filter((m) => m.state === 'done')});
    moveIn(copy);
  } catch (e) {
    fs.rmSync(dir, {recursive: true, force: true});
    throw e;
  }
  return project;
}

function move(from: string, to: string) {
  if (fs.existsSync(to)) throw new AppError('changed', '같은 번호의 폴더가 이미 있습니다', '폴더를 열어 둘 중 하나를 다른 곳으로 옮겨 주세요.');
  fs.mkdirSync(path.dirname(to), {recursive: true});
  try {
    rename(from, to);
  } catch {
    throw new AppError('busy', '다른 프로그램이 이 폴더의 파일을 쓰고 있습니다', '열어 둔 폴더나 영상을 닫고 다시 시도해 주세요.');
  }
}
export function trashProject(id: string) {
  move(projectDir(id), path.join(trashHome(), id));
  writeJson(trashedFile(id), {at: now()});
  forget(id);
  dropScratch(id);
}
/** 휴지통에 넣은 때. 폴더 옆에 둔다 */
const trashedFile = (id: string) => path.join(trashHome(), `${id}.json`);
const trashedAt = (id: string) => { try { const at = Date.parse((JSON.parse(fs.readFileSync(trashedFile(id), 'utf8')) as {at: string}).at); return Number.isNaN(at) ? null : at; } catch { return null; } };
const notInTrash = () => new AppError('not_found', '휴지통에 없는 영상입니다', '화면을 새로 고쳐 주세요.');
/** 되돌릴 수 없게 지운다. 먼저 옮기므로 도중에 꺼져도 반쪽이 남지 않는다. 영상마다의 사용량 기록은 남는다 */
export function discardProject(id: string): Promise<void> {
  if (!foldersIn(trashHome()).includes(id)) throw notInTrash();
  const to = path.join(LEAVING, `video-${randomInt(2 ** 47).toString(36)}`);
  move(path.join(trashHome(), id), to);
  fs.rmSync(trashedFile(id), {force: true});
  return fs.promises.rm(to, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
/** 휴지통에서 오래된 것을 지운다. 언제 넣었는지 적지 않던 때의 것은 지금 넣은 것으로 본다 */
export async function emptyOldTrash(days: number, at = Date.now()) {
  for (const id of foldersIn(trashHome())) {
    const when = trashedAt(id);
    if (when === null) writeJson(trashedFile(id), {at: new Date(at).toISOString()});
    else if (at - when >= days * 86_400_000) await discardProject(id);
  }
}
export function restoreProject(id: string) {
  const from = trashHome();
  if (!foldersIn(from).includes(id)) throw notInTrash();
  move(path.join(from, id), path.join(projectsHome(), id));
  fs.rmSync(trashedFile(id), {force: true});
}
export const listTrash = () => { const home = trashHome(); return foldersIn(home).map((id) => ({id, title: titleOf(path.join(home, id)) ?? id, /** 휴지통에 넣은 때 */ at: trashedAt(id)})); };

function titleOf(dir: string) {
  try { return readSaved(path.join(dir, 'project.json'), Project)?.title ?? null; } catch { return null; }
}

/** 서버를 켤 때 한 번. 만들다 만 폴더를 치운다 */
export const clearTemp = () => fs.rmSync(TEMP, {recursive: true, force: true});
/** 서버를 켤 때 사람마다 한 번. 받다가 꺼져 남은 음원 조각과 임시 디스크에서 옮기다 만 영상을 치운다 */
export function clearHalfSounds() {
  for (const id of listProjects()) {
    const dir = path.join(projectsHome(), id, 'sounds');
    try { fs.rmSync(path.join(projectsHome(), id, 'render', 'new.mp4.part'), {force: true}); } catch (e) { console.error(e); }
    if (isFolder(dir)) for (const name of fs.readdirSync(dir)) if (HALF_SOUND.test(name)) try { fs.rmSync(path.join(dir, name), {force: true}); } catch (e) { console.error(e); }
  }
}

/** 폴더 하나의 크기(바이트). skip이 참인 폴더는 세지 않는다 */
export async function sizeOf(dir: string, skip?: (name: string, depth: number) => boolean, depth = 0): Promise<number> {
  let total = 0;
  for (const f of await fs.promises.readdir(dir, {withFileTypes: true}).catch(() => [])) {
    const at = path.join(dir, f.name);
    total += f.isDirectory() ? (skip?.(f.name, depth) ? 0 : await sizeOf(at, skip, depth + 1)) : ((await fs.promises.stat(at).catch(() => null))?.size ?? 0);
  }
  return total;
}
export async function storage() {
  const ids = listProjects(), home = projectsHome();
  let bytes = 0;
  for (const id of ids) bytes += await sizeOf(path.join(home, id));
  const inside = path.relative(ROOT, home);
  return {/** 서버의 폴더가 어디인지는 회원에게 알리지 않는다 */ folder: !isOwner() ? '' : inside.startsWith('..') ? home : inside, videos: ids.length, bytes, trash: listTrash()};
}

/* ───────── 계정 폴더 바로 아래의 파일 ───────── */

const settingsFile = () => path.join(account().dir, 'settings.json'), libraryFile = () => path.join(account().dir, 'library.json');
export const readSettings = () => readSaved(settingsFile(), Settings) ?? FIRST_SETTINGS;
export const writeSettings = (settings: Settings) => writeJson(settingsFile(), settings);
const readLibrary = () => readSaved(libraryFile(), Library) ?? {v: VERSION, videos: {}};
/** 지금 있는 영상을 적어 두고, 전에 있었는데 폴더가 없어진 영상을 돌려준다 */
export function lostVideos(present: {id: string; title: string}[]) {
  const library = readLibrary(), old = library.videos;
  const fresh = present.filter(({id, title}) => old[id]?.title !== title);
  if (fresh.length) writeJson(libraryFile(), {...library, videos: {...old, ...Object.fromEntries(fresh.map(({id, title}) => [id, {title, seen: now()}]))}});
  const here = new Set(listProjects());
  return Object.entries(old).filter(([id]) => !here.has(id)).map(([id, {title}]) => ({id, title}));
}
export function forget(id: string) {
  const library = readLibrary();
  if (!(id in library.videos)) return;
  delete library.videos[id];
  writeJson(libraryFile(), library);
}

/* ───────── API 키 ───────── */

/** 서버에서 잠가 둔 키. 계정의 폴더마다 하나이고 백업에는 넣지 않는다 */
export const SEALED = 'keys.json';
const Sealed = z.strictObject({v: z.literal(1), keys: z.record(z.string(), z.string())});
const sealedFile = () => path.join(account().dir, SEALED);
let told = false;
/** 파일이 깨지면 키를 되찾을 수 없다. 설정 화면이 열려 다시 넣을 수 있게 빈 것으로 본다 */
const readSealed = (): Record<string, string> => { try { return readSaved(sealedFile(), Sealed)?.keys ?? {}; } catch (e) { if (!(e instanceof AppError)) throw e; if (!told) console.error('저장된 API 키 파일이 깨져 읽지 못했습니다'); told = true; return {}; } };
/** 회원의 키는 언제나 잠근다. 운영자의 키도 여는 열쇠(KEYS_SECRET)가 있으면 잠근다. ENV_FILE은 검사와 점검에서만 쓴다 */
const isSealed = () => SERVER_MODE && (!isOwner() || (hasVault() && !process.env.ENV_FILE));

/** 잠그지 않은 키. 서버에서는 앱의 폴더가 올릴 때마다 새것이라 키도 자료 폴더에 둔다. 백업에는 넣지 않는다 */
export const KEY_FILE = 'keys.env';
const OWNER_ENV = process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : SERVER_MODE ? path.join(DATA, KEY_FILE) : path.join(ROOT, '.env');
const readEnv = () => (fs.existsSync(OWNER_ENV) ? fs.readFileSync(OWNER_ENV, 'utf8') : '');
const lineOf = (name: string) => new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*(.*?)[ \\t]*$`, 'gm');
const inText = (text: string, name: string) => lineOf(name).exec(text)?.[1]?.replace(/^(["'])(.*)\1$/, '$2') || null;
/** 회원의 키는 자기 폴더에만 있다. 키가 없어도 운영자의 것을 대신 읽지 않는다. 열지 못하는 키는 없는 것으로 보고 다시 넣게 한다 */
export function envValue(name: string): string | null {
  if (!isSealed()) return inText(readEnv(), name);
  const kept = readSealed()[name], value = kept === undefined ? null : unseal(account().id, name, kept);
  if (kept !== undefined && value === null && !told) { told = true; console.error('저장된 API 키를 열지 못했습니다. KEYS_SECRET이 바뀌었으면 키를 다시 넣어야 합니다'); }
  return value;
}
/** 다른 줄은 그대로 두고 이 이름의 줄만 바꾼다. null이면 값을 지운다. 값에 줄바꿈이 없는지는 부르는 쪽이 먼저 본다 */
export function saveEnv(name: string, value: string | null) {
  if (isSealed()) {
    if (!hasVault()) throw new AppError('not_ready', '이 서버는 API 키를 안전하게 저장할 준비가 되지 않았습니다', '운영자에게 알려 주세요.');
    const {[name]: _, ...rest} = readSealed();
    return writeJson(sealedFile(), {v: 1, keys: value === null ? rest : {...rest, [name]: seal(account().id, name, value)}} satisfies z.infer<typeof Sealed>);
  }
  const text = readEnv(), line = `${name}=${value ?? ''}`, old = lineOf(name);
  if (old.test(text)) writeText(OWNER_ENV, text.replace(old, () => line));
  else if (value !== null) writeText(OWNER_ENV, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}
/** 이 값은 Pixabay에 보내는 요청에만 쓴다. 화면, 기록, 오류에 넣지 않는다 */
/** 잠그기 전에 글 그대로 적어 둔 키를 잠그고 그 파일을 지운다. 서버를 켤 때 사람마다 한 번 */
export function sealOld() {
  const file = path.join(account().dir, KEY_FILE);
  if (!isSealed() || !hasVault() || !fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8'), kept = readSealed();
  for (const [, name] of text.matchAll(/^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*=/gm)) { const value = inText(text, name!); if (value && !(name! in kept)) saveEnv(name!, value); }
  fs.rmSync(file);
}
export const pixabayKey = () => envValue('PIXABAY_API_KEY');
export const savePixabayKey = (key: string) => saveEnv('PIXABAY_API_KEY', key);

/* ───────── 예비 방식(make)이 읽는 폴더 ───────── */

/** 영상 폴더 하나를 통째로 읽는다. data 밖의 표본도 같은 양식이다 */
export function loadProject(folder: string) {
  const dir = path.resolve(folder), part = <K extends keyof Parts>(name: K) => readPartIn(dir, name), project = readSaved(path.join(dir, 'project.json'), Project);
  if (!project) throw new Error(`${dir}에 project.json이 없습니다`);
  return {dir, project, edit: editIn(dir, project, part('scenes').scenes), research: part('research'), script: part('script'), scenes: part('scenes'), media: part('media'), voice: part('voice'), sounds: part('sounds')};
}
export type Loaded = ReturnType<typeof loadProject>;

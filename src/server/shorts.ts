import fs from 'node:fs';
import path from 'node:path';
import {within} from '../ai/checks.ts';
import type * as ai from '../ai/forms.ts';
import {message} from '../ai/message.ts';
import {LIMITS} from '../look.ts';
import type {z} from 'zod';
import {Asks, Edit, LENGTHS, Media, Project, Research, Reviews, Scenes, Script, Sounds, VERSION, VoiceTakes} from '../schema.ts';
import {cropRisk, groundless, guessSeconds, idsIn, overlap, replaced, shareWords, spanOf, type Loose, type NewLine, type Range} from '../shorts.ts';
import {peopleIn} from '../real.ts';
import {isBasic, songIn} from '../sound.ts';
import {FPS} from '../video/input.ts';
import {fitClip, runsOf} from '../video/timeline.ts';
import {cachedNow, cacheNow} from './cache.ts';
import {ask} from './connect/ask.ts';
import {isOwner, own} from './account.ts';
import {AppError, copyImages, isFull, listProjects, moveIn, newId, print, projectDir, readFilm, readJob, readProject, TEMP, writeJson} from './files.ts';
import {whileWriting} from './jobs.ts';
import {holdRoom} from './limits.ts';
import {stateOf} from './state.ts';
import {cardsFor, twice} from './story.ts';
import {factOf, isStaleResearch, partsOf, printAsks, printFact, printPick, printScript, printTopic, scenesOf, timelineOf, viewOf} from './view.ts';

/** 완성한 롱폼에서 구간을 골라 새 쇼츠로 만든다. 원본은 읽기만 하고 한 글자도 고치지 않는다 (docs/09 8장) */

type Option = z.infer<typeof ai.Shorts>['options'][number];
type End = z.infer<typeof ai.ShortsEnds>['first'][number];
export type Ends = {first: End[]; last: End[]; /** 가운데에서 앞이 잘려 뜻을 알 수 없게 된 말 */ loose: Loose[]};
/** 제안은 원본 폴더에 적지 않고 하루 동안 따로 둔다. 화면을 나갔다 와도 다시 시키지 않는다 */
type Kept = {options: Option[]; note: string | null; ends: Record<string, Ends>};

/** 완성한 가로 영상만. 고치고 다시 만들지 않은 영상은 음성이나 확인이 빠져 있을 수 있다 */
function source(id: string) {
  const project = readProject(id);
  if (project.format !== 'long') throw new AppError('bad_input', '가로 영상만 쇼츠로 바꿀 수 있습니다', '세로 영상은 이미 쇼츠로 올릴 수 있습니다.');
  const parts = partsOf(project), view = viewOf(parts);
  if (!readFilm(id) || stateOf(project, readJob(id), parts, view).status !== 'done') throw new AppError('not_ready', '완성한 영상만 쇼츠로 바꿀 수 있습니다', '영상을 먼저 만들어 주세요. 완성한 뒤에 고쳤다면 다시 만들어야 합니다.');
  return {project, parts, view};
}
/** 받아 둔 제안은 cache에 함께 있다. 회원의 것은 계정을 붙여 가른다. 이 PC의 것은 전에 받아 둔 것을 그대로 찾게 둔다 */
const keyOf = (id: string, lines: Script['lines']) => `shorts ${isOwner() ? id : own(id)} ${printScript(lines)}`;
const keptOf = (key: string): Kept => cachedNow<Kept>(key) ?? {options: [], note: null, ends: {}};
const rangeKey = ({from, to}: Range) => `${from}-${to}`;

/** 이 롱폼에서 만든 쇼츠. lines는 지금 대본에도 있는 문장의 번호다. 대본을 새로 쓰면 같은 번호가 다른 글이 되므로 글로 찾는다. 먼저 만든 것부터. 읽을 수 없는 영상은 건너뛴다 */
export const madeFrom = (id: string, now: Script['lines']) => listProjects().flatMap((p) => {
  try { const {title, origin} = readProject(p); return origin?.project === id ? [{id: p, title, at: origin.at, lines: origin.lines.flatMap((l) => now.find((x) => x.text === l.text)?.id ?? [])}] : []; } catch { return []; }
}).sort((a, b) => a.at.localeCompare(b.at));
export function shortsOf(id: string) {
  const {parts: {script}, view} = source(id), {options, note, ends} = keptOf(keyOf(id, script.lines));
  return {options: options.filter((o) => spanOf(view.lines, o)), note, ends, made: madeFrom(id, script.lines)};
}

/* ───────── 제안 ───────── */

/** 구간 3개를 받는다. again이면 앞에서 낸 곳을 피해 새로 받는다 */
export async function suggestShorts(id: string, again: boolean) {
  const {project, parts: {script}, view} = source(id), key = keyOf(id, script.lines), old = keptOf(key), made = madeFrom(id, script.lines), [least, most] = LIMITS.shorts;
  if (old.options.length && !again) return;
  if (script.lines.length < 2) throw new AppError('bad_input', '문장이 하나뿐인 영상입니다', '이 영상은 구간을 나눌 수 없습니다.');
  // 짧은 영상에서는 겹치지 않는 구간을 셋이나 고를 수 없다
  const count = Math.max(1, Math.min(3, Math.floor(view.total / least))), short = view.total < least, avoid = [...made.flatMap((m) => (m.lines.length ? [{from: m.lines[0]!, to: m.lines.at(-1)!}] : [])), ...old.options.map(({from, to}) => ({from, to}))];
  const lines = script.lines.map((l, i) => ({id: l.id, section: script.sections.find((s) => s.id === l.section_id)?.name ?? '', start: Math.round(view.lines[i]!.start * 10) / 10, seconds: Math.round(view.lines[i]!.seconds * 10) / 10, text: l.text}));
  const span = (o: Range) => spanOf(view.lines, o), known = (o: Option) => idsIn(script.lines, o);
  /** 길이는 조금 벗어나도 고친 뒤 쓸 수 있다. 쇼츠로 올릴 수 없는 길이와 겹치는 것만 버린다 */
  const bad = (o: Option, before: Option[]) => { const s = span(o); return !s || s.count < 2 ? `${o.from}~${o.to}: 없는 문장이거나 순서가 다르다. 두 문장 이상을 고른다` : s.seconds > LIMITS.shortsMost ? `${o.from}~${o.to}: ${Math.round(s.seconds)}초라 너무 길다` : before.some((b) => overlap(known(b), known(o)) > 0) ? `${o.from}~${o.to}: 다른 구간과 겹친다` : !o.title.trim() || !o.why.trim() ? `${o.from}~${o.to}: 제목이나 까닭이 비었다` : null; };
  const {answer, failed} = await twice(
    (note) => ask('shorts', message({title: project.title, count, seconds: short ? {min: Math.round(view.total * 0.4), max: Math.ceil(view.total)} : {min: least, max: most}, ...(avoid.length && {made: avoid})}, {script: lines}, `쇼츠로 만들 구간을 고른다.${note}`), {project: id}),
    (a) => [...(a.options.length ? [] : ['구간이 하나도 없다']), ...a.options.flatMap((o, i) => { const why = bad(o, a.options.slice(0, i)), s = span(o); return why ? [why] : s && !short && (s.seconds < least - 3 || s.seconds > most + 3) ? [`${o.from}~${o.to}: ${Math.round(s.seconds)}초다. ${least}~${most}초로 맞춘다`] : []; })],
  );
  const options: Option[] = [];
  for (const o of answer.options) if (options.length < 3 && !bad(o, options)) options.push({...o, title: o.title.trim().slice(0, 100)});
  if (!options.length) throw failed ?? new AppError('broken', '쇼츠로 만들 만한 구간을 받지 못했습니다', '다시 제안받거나 문장을 직접 골라 주세요.');
  cacheNow(key, {...keptOf(key), options, note: answer.note} satisfies Kept);
}

/** 첫 문장과 끝 문장의 새 후보. 원본의 문장과 근거에 없는 사실이나 숫자가 든 것은 다시 시켜도 그대로면 버린다 */
export async function suggestEnds(id: string, range: Range, again: boolean) {
  const {parts: {script, research}, view} = source(id), key = keyOf(id, script.lines), old = keptOf(key), at = spanOf(view.lines, range);
  if (!at || at.count < 2) throw new AppError('bad_input', '문장을 두 개 이상 골라 주세요', '쇼츠로 만들 구간을 다시 골라 주세요.');
  if (old.ends[rangeKey(range)] && !again) return;
  const lines = script.lines.slice(at.first, at.last + 1), said = lines.map((l) => l.text), cited = new Set(lines.flatMap((l) => l.source_ids)), cards = research.materials.filter((m) => cited.has(m.id)), before = script.lines.slice(Math.max(0, at.first - 3), at.first).map((l) => l.text);
  const {question} = old.options.find((o) => o.from === range.from && o.to === range.to) ?? {question: script.promise}, wrong = (o: End) => groundless(o, said, cards);
  const {answer} = await twice(
    (note) => ask('shorts-ends', message({question, before, lines: lines.map(({id: l, kind, text, source_ids}) => ({id: l, kind, text, source_ids}))}, {materials: cardsFor(cards)}, `첫 문장과 끝 문장의 후보를 쓰고 끊긴 말을 찾는다.${note}`), {project: id}),
    (a) => [...(a.first.length ? [] : ['first가 비었다']), ...(a.last.length ? [] : ['last가 비었다']), ...[...a.first, ...a.last].flatMap(wrong)],
  );
  const good = (list: End[], was: string) => list.map((o) => ({...o, text: o.text.replace(/\s+/g, ' ').trim(), source_ids: o.source_ids.filter((x) => cited.has(x))})).filter((o) => !wrong(o).length && o.text !== was).slice(0, 2);
  const ends: Ends = {
    first: good(answer.first, said[0]!), last: good(answer.last, said.at(-1)!),
    loose: answer.loose.flatMap((x) => (lines.some((l) => l.id === x.id && within(x.words, l.text)) ? [{...x, why: '무엇을 가리키는지 알 수 없을 수 있습니다'}] : [])),
  };
  if (!ends.first.length && !ends.last.length) throw new AppError('broken', '원본의 근거에 맞는 새 문장을 받지 못했습니다', '지금 문장을 그대로 쓰거나 다시 제안받아 주세요.');
  const now = keptOf(key);
  cacheNow(key, {...now, ends: {...now.ends, [rangeKey(range)]: ends}} satisfies Kept);
}

/* ───────── 새 영상으로 저장 ───────── */

export type ShortsPlan = Range & {/** 화면이 본 대본의 지문 */ seen: string; title: string | null; question: string | null; /** null이면 지금 문장 그대로 */ first: NewLine | null; last: NewLine | null};
const tooLong = () => new AppError('bad_input', `쇼츠는 ${LIMITS.shortsMost / 60}분까지 올릴 수 있습니다`, '문장을 빼거나 더 짧은 문장을 골라 주세요.');
const now = () => new Date().toISOString(), REWROTE = '문장을 새로 썼습니다. 이 화면이 맞는지 확인해 주세요';

/** 남은 장면과 구간, 영상 전체에 건 자료 요청만 옮긴다. 없어진 자리의 것과 "이전 대본의 요청"은 원본에만 둔다 */
function asksFor(asks: Asks, scenes: Set<string>, sections: Set<string>): Asks {
  // 영상 전체의 요청이라도 걸리는 장면이 하나도 없으면 뺀다. 남기면 새 영상의 모든 장면에 걸린다
  const kept = asks.asks.filter((a) => (a.scope === 'phrase' ? scenes.has(a.target!) : a.scope === 'section' ? sections.has(a.target!) : !a.refined?.affects.length || a.refined.affects.some((s) => scenes.has(s))));
  return {...asks, asks: kept, questions: asks.questions.filter((q) => kept.some((a) => a.id === q.ask_id)), old: []};
}

/**
 * 원본의 표에서 구간에 드는 줄만 골라 새 영상의 표를 만들고, 거기에 쓰는 파일만 베낀다.
 * 문장, 장면, 구간, 자료, 소리의 번호는 원본의 것을 그대로 써서 서로 이어진 것이 끊기지 않는다. 음성은 목소리의 종류를 보지 않고 있는 줄을 그대로 옮긴다
 */
export async function makeShorts(id: string, plan: ShortsPlan) {
  const {project, parts, view} = source(id), {script, research, voice, media, reviews, asks, scenes, edit, sounds} = parts, at = spanOf(view.lines, plan);
  if (print(script.lines) !== plan.seen) throw new AppError('changed', '그 사이에 원본의 대본이 바뀌었습니다', '화면을 새로 고친 뒤 다시 시도해 주세요.');
  if (!at || at.count < 2) throw new AppError('bad_input', '문장을 두 개 이상 골라 주세요', '쇼츠로 만들 구간을 다시 골라 주세요.');
  const from = script.lines.slice(at.first, at.last + 1), cited = new Set(from.flatMap((l) => l.source_ids)), cards = research.materials.filter((m) => cited.has(m.id));
  for (const line of [plan.first, plan.last]) if (line && groundless(line, from.map((l) => l.text), cards).length) throw new AppError('bad_input', '새 문장에 원본의 근거에 없는 내용이 있습니다', '다른 제안을 고르거나 지금 문장을 그대로 써 주세요.');

  /* 대본. 새로 쓴 문장은 근거를 물려받고, 사실이면 다시 확인한다 */
  const swap = (line: Script['lines'][number], next: NewLine | null): Script['lines'][number] => {
    const made = next && replaced(line, {...next, source_ids: next.source_ids.filter((x) => cited.has(x))});
    return made && made.text !== line.text ? {...line, ...made, by: 'ai', checked: null, read_as: null} : line;
  };
  const lines = from.map((l, i) => (i === 0 ? swap(l, plan.first) : i === from.length - 1 ? swap(l, plan.last) : l)), changed = new Set(lines.filter((l, i) => l !== from[i]).map((l) => l.id)), ids = new Set(lines.map((l) => l.id));
  // 아직 읽지 않은 문장의 길이는 화면과 같은 방법으로 어림한다
  const said = script.lines.map((l, i) => ({text: l.text, seconds: view.lines[i]!.seconds})), lengthOf = (l: Script['lines'][number], i: number) => (changed.has(l.id) ? guessSeconds(l.text, said) : view.lines[at.first + i]!.seconds);
  /** 구간의 문장마다 새 영상에서의 시각. 앞의 쉬는 시간은 원본 그대로다 */
  const timed: {id: string; start: number; seconds: number}[] = [];
  for (const [i, l] of lines.entries()) { const last = timed.at(-1), was = view.lines[at.first + i]!, before = view.lines[at.first + i - 1]; timed.push({id: l.id, start: last && before ? last.start + last.seconds + was.start - before.start - before.seconds : 0, seconds: lengthOf(l, i)}); }
  const seconds = timed.at(-1)!.start + timed.at(-1)!.seconds;
  if (seconds > LIMITS.shortsMost) throw tooLong();
  const sections = script.sections.filter((s) => lines.some((l) => l.section_id === s.id)).map((s) => ({...s, seconds: Math.max(1, Math.round(lines.reduce((n, l, i) => n + (l.section_id === s.id ? lengthOf(l, i) : 0), 0) * 10) / 10)}));
  const made: Script = {...script, titles: [], promise: plan.question?.trim() || script.promise, template: null, lines, sections, missing: [], notes: []};

  /* 장면. 자료와 모양은 그대로 두고, 세로에서 잘릴 만한 것과 문장이 바뀐 것만 확인하게 한다 */
  const {timeline} = timelineOf(parts, view), runs = runsOf(timeline.scenes), byId = new Map(media.media.map((m) => [m.id, m])), rows: Scenes['scenes'] = [];
  for (const [i, line] of lines.entries()) {
    const own = scenesOf(from[i]!, scenes.scenes) ?? [];
    if (!changed.has(line.id)) { rows.push(...own); continue; }
    const words = shareWords(line.text, own.map((s) => s.text));
    rows.push(...own.slice(0, words.length).map((s, n) => {
      // 새 글에 나오는 실제 인물을 장면에도 적어, 그 사람을 AI로 만들지 않게 한다
      const next = {...s, people: [...new Set([...s.people, ...peopleIn(line.text, scenes.scenes)])], text: words[n]!, from: print(line.text), shift: 0, insert: null, mark: null, look: s.look && {...s.look, hidden: false, marks: []}, caption: {text: null, split: null, breaks: [null, null] as [null, null]}};
      return {...next, pick_from: printPick(next), sure: false, reason: REWROTE, kept: null};
    }));
  }
  const first = rows[0], whole = first && runs.find((r) => { const s = timeline.scenes.find((x) => x.id === first.id); return s && s.from >= r.from && s.from < r.from + r.frames; });
  // 앞 장면의 자료가 이어지던 곳에서 자르면, 보일 자리와 클립의 시각을 이어받는다
  if (first && whole && whole.id !== first.id) {
    const s = timeline.scenes.find((x) => x.id === first.id)!;
    rows[0] = {...first, focus: whole.focus, mark: whole.mark ?? first.mark, motion: whole.motion, start: byId.get(whole.pick ?? '')?.kind === 'clip' ? whole.start + (s.from - whole.from) / FPS : 0};
  }
  // 새 영상에서 이어질 장면 전체를 클립이 채우는지 본다. 모자라면 원본이 시작하던 곳, 그래도 모자라면 클립의 처음부터 쓴다
  for (const run of runsOf(timelineOf({script: made, scenes: {v: VERSION, scenes: rows}, edit}, {lines: timed, total: seconds}).timeline.scenes)) {
    const m = byId.get(run.pick ?? ''), i = rows.findIndex((s) => s.id === run.id), fits = (start: number) => fitClip(m!.seconds!, start, run.frames / FPS).enough;
    if (m?.kind === 'clip' && m.seconds && i >= 0 && !fits(run.start)) rows[i] = {...rows[i]!, start: [i === 0 && whole ? whole.start : 0, 0].find(fits) ?? run.start};
  }
  const shown = rows.map((s, i): Scenes['scenes'][number] => {
    const base = {...s, reviewed: null}, before = rows[i - 1];
    if (changed.has(s.line_id)) return base;
    // 앞 장면과 같은 자료면 한 번만 묻는다
    const risk = (before && before.pick === s.pick && !before.insert ? null : cropRisk(byId.get(s.pick ?? ''), s)) ?? (s.insert && cropRisk(byId.get(s.insert.media), {...s, focus: null}));
    return risk ? {...base, pick_from: printPick(base), sure: false, reason: risk, kept: null} : base;
  });

  /* 자료. 쓰는 것과 되돌릴 처음 자료는 파일까지, 바꿔 볼 후보는 작은 그림만 옮긴다. 후보는 고를 때 다시 받는다 */
  const root = projectDir(id), here = (dir: string, file: string | null) => file !== null && fs.existsSync(path.join(root, dir, file));
  const used = new Set(shown.flatMap((s) => [s.pick, s.insert?.media])), firsts = new Set(shown.map((s) => s.first_pick)), near = new Set(shown.flatMap((s) => s.candidates.map((c) => c.media)));
  // 숫자 뒤에 깐 사진은 고른 자료가 아니어도 출처를 적어야 한다. 파일은 숫자 화면과 같은 것이다
  const drawnOn = (m: string | null | undefined) => { const drawn = byId.get(m ?? '')?.drawn; return drawn && 'back' in drawn && drawn.back ? [drawn.back] : []; }, behind = new Set([...used, ...firsts, ...near].flatMap(drawnOn)), places = new Set(shown.map((s) => s.id));
  const pictures = media.media.flatMap((m0) => {
    // AI로 만든 것이 옮기지 않은 장면의 것이면 자리만 비운다. 도구, 주문 글, 화면의 표시는 그대로 남는다
    const m = m0.ai?.scene && !places.has(m0.ai.scene) ? {...m0, ai: {...m0.ai, scene: null}} : m0;
    // 쓰지 않는 것은 파일이 없어도 만들 수 있다. 되돌릴 수 없는 처음 자료는 아래에서 비운다
    const light = here('thumbs', m.thumb) ? m : {...m, thumb: null};
    if (used.has(m.id)) return [light];
    // 이 장면을 위해 AI로 만든 것은 후보에 보이고, 다시 받을 곳이 없다
    if ((m.ai?.scene || behind.has(m.id)) && here('assets', m.file)) return [light];
    if (firsts.has(m.id) && ((m.drawn && !m.file) || here('assets', m.file))) return [light];
    return near.has(m.id) ? (m.drawn && (!m.file || here('assets', m.file)) ? [light] : m.file_url ? [{...light, file: null, sha256: null, received: null}] : []) : [];
  });
  const kept = new Map(pictures.map((m) => [m.id, m])), ready = (m: string | null) => { const x = m === null ? undefined : kept.get(m); return x !== undefined && (x.drawn !== null || x.file !== null); };
  const listed = shown.map((s) => ({...s, first_pick: ready(s.first_pick) ? s.first_pick : null, candidates: s.candidates.filter((c) => kept.has(c.media))}));

  /* 소리. 구간에 나오던 곡만 남기고, 끝에서 뚝 끊기지 않게 줄인다. 효과음은 장면을 따라온다 */
  const songs = edit.music.flatMap((m) => { const own = m.sections && m.sections.filter((x) => sections.some((s) => s.id === x)); return own?.length === 0 ? [] : [{...m, sections: own}]; });
  const heard = new Set(sections.map((s) => songIn(songs, s.id)?.id)), music = songs.filter((m) => heard.has(m.id)).map((m) => ({...m, fade_out: Math.max(m.fade_out, LIMITS.shortsFade)})), effects = edit.effects.filter((x) => shown.some((s) => s.id === x.scene));
  const noise = new Set([...music.map((m) => m.id), ...effects.map((x) => x.sound).filter((x) => !isBasic(x))]), tracks = sounds.sounds.filter((s) => noise.has(s.id));

  /* 음성은 고른 것 하나와 거기에 속도를 맞춘 파일만 */
  const takes = voice.lines.filter((v) => ids.has(v.line_id) && !changed.has(v.line_id)).map((v) => ({...v, takes: v.takes.filter((t) => t.id === v.take)}));

  const copy = newId(), when = now(), dir = path.join(TEMP, copy), quiet = asksFor(asks, new Set(shown.map((s) => s.id)), new Set(sections.map((s) => s.id)));
  // 판정은 같은 구간의 앞 문장까지 보고 한 것이다. 앞이 바뀌거나 잘렸으면 옮기지 않고 어느 문장인지 적어 둔다
  const facts = lines.flatMap((l, i) => (changed.has(l.id) ? [] : factOf(from[i]!, script.lines, research.materials, reviews.facts) ?? [])), recheck = facts.filter((f) => printFact(lines.find((l) => l.id === f.line_id)!, lines, research.materials) !== f.from).map((f) => f.line_id);
  const next: Project = {
    ...project, id: copy, created: when, updated: when, title: (plan.title?.trim() || project.title).slice(0, 100), original: null, suggestions: [], ideas: [], format: 'short', target_seconds: LENGTHS.short.reduce((a, b) => (Math.abs(b - seconds) < Math.abs(a - seconds) ? b : a)), publish: null, chapters: null, thumbnail: null,
    origin: {project: id, title: project.title, at: when, lines: from.map(({id: l, text}, i) => ({id: l, no: at.first + i + 1, text})), recheck, people: [...new Set([...(project.origin?.people ?? []), ...scenes.scenes.flatMap((s) => s.people)])]},
    // 바뀐 문장이 없고 원본을 확정했으면 이미 확인한 대본이다
    confirmed: {script: changed.size || !view.confirmed ? null : {at: when, from: printScript(lines)}, asks: view.asked ? {at: when, from: printAsks(quiet)} : null, watched: null},
  };
  // 문장이 바뀌었으면 옛 지문을 남겨 더빙 전에 다시 검토하게 한다. 그때 "그대로 사용"으로 닫은 지적을 알아보게 남은 문장의 지적도 옮긴다
  const stays = (x: {target_id: string}) => ids.has(x.target_id) && !changed.has(x.target_id), same = !changed.size && reviews.script?.from === printScript(script.lines);
  const review = reviews.script && {...reviews.script, from: same ? printScript(lines) : reviews.script.from, results: reviews.script.results.map((x) => ({...x, evidence: x.evidence.filter(stays)})), issues: reviews.script.issues.filter(stays), for_human: reviews.script.for_human.filter(stays)};
  const tables = {
    script: Script.parse(made), scenes: Scenes.parse({v: VERSION, scenes: listed}), media: Media.parse({v: VERSION, media: pictures}), voice: VoiceTakes.parse({...voice, lines: takes}), asks: Asks.parse(quiet), sounds: Sounds.parse({...sounds, sounds: tracks}),
    reviews: Reviews.parse({v: VERSION, script: review, scenes: null, facts: facts.filter((f) => !recheck.includes(f.line_id))}),
    // 길이가 달라져도 다시 조사할 까닭은 없다. 방향은 고른 것만 남긴다
    research: Research.parse({...research, from: research.from === null || isStaleResearch(project, research) ? research.from : printTopic(next), directions: research.directions.filter((d) => d.id === project.direction).map((d) => ({...d, media_ids: d.media_ids.filter((x) => pictures.some((m) => m.id === x))}))}),
  };
  const files = [
    ...pictures.flatMap((m) => [...(m.file ? [path.join('assets', m.file)] : []), ...(m.thumb ? [path.join('thumbs', m.thumb)] : [])]),
    ...takes.flatMap((v) => [...v.takes.map((t) => t.file), v.out.file]).map((f) => path.join('voice', f)), ...tracks.flatMap((s) => [s.file, s.original, ...(s.proof ? [s.proof] : [])]).map((f) => path.join('sounds', f)),
  ];
  let done = () => {};
  try {
    await whileWriting(id, async () => {
      done = await holdRoom([...new Set(files)].reduce((n, file) => n + (fs.statSync(path.join(root, file), {throwIfNoEntry: false})?.size ?? 0), 0));
      writeJson(path.join(dir, 'project.json'), Project.parse(next));
      for (const [name, table] of Object.entries(tables)) writeJson(path.join(dir, `${name}.json`), table);
      for (const file of new Set(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
        await fs.promises.copyFile(path.join(root, file), path.join(dir, file));
      }
      writeJson(path.join(dir, 'edit.json'), Edit.parse({...edit, base: copyImages(edit.base, root, dir), look: copyImages(edit.look, root, dir), music, effects}));
    });
    moveIn(copy);
  } catch (e) {
    fs.rmSync(dir, {recursive: true, force: true});
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !isFull(e)) throw new AppError('not_ready', '원본에서 쓰던 파일을 찾을 수 없습니다', '원본의 자료나 음성 파일을 지웠다면 되돌린 뒤 다시 시도해 주세요.');
    throw e;
  } finally { done(); }
  return {id: copy, page: stateOf(next, null).page, /** 다시 확인하고 음성을 만들 문장 수 */ changed: changed.size, /** 그 가운데 사실 확인이 남은 문장 수 */ facts: lines.filter((l) => changed.has(l.id) && l.kind === 'fact').length, /** 보일 자리를 확인할 장면 수 */ check: shown.filter((s) => !s.sure && s.kept === null).length};
}

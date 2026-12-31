import {letters, plain} from '../ai/checks.ts';
import type {Asks, Credit, Media, Project, Research, Reviews, Scenes, Script, Template, VoiceTakes} from '../schema.ts';
import {averageSeconds, CHARS_PER_SECOND} from '../style.ts';
import {FPS} from '../video/input.ts';
import {buildTimeline, fitClip, runsOf, timesOf, type SceneIn} from '../video/timeline.ts';
import {isHeld} from './connect/nasa.ts';
import {print, readPart, readProjectTemplate, readSettings} from './files.ts';

/** 저장하지 않고 계산하는 것: 지문, 다시 확인할 것, 문장의 시각 */

export type Line = Script['lines'][number];
export type Scene = Scenes['scenes'][number];
type Parts = {project: Project; research: Research; script: Script; scenes: Scenes; voice: VoiceTakes; reviews: Reviews; media: Media; asks: Asks; template: Template};
export const partsOf = (project: Project): Parts => ({
  project, research: readPart(project.id, 'research'), script: readPart(project.id, 'script'), scenes: readPart(project.id, 'scenes'),
  voice: readPart(project.id, 'voice'), reviews: readPart(project.id, 'reviews'), media: readPart(project.id, 'media'), asks: readAsks(project.id), template: readProjectTemplate(project.id),
});

/* ───────── 지문 (docs/11 "다시 확인"이 퍼지는 규칙) ───────── */

export const printTopic = (p: Project) => print(p.topic, p.detail, p.target_seconds);
export const printDirection = (r: Research, id: string | null) => {
  const d = r.directions.find((x) => x.id === id);
  return d ? print(d.title, d.question, d.summary) : null;
};
export const printCheck = (line: Pick<Line, 'text' | 'source_ids'>, materials: Research['materials']) => print(line.text, line.source_ids.map((id) => [id, materials.find((m) => m.id === id)?.quote ?? null]));
export const printScript = (lines: Line[]) => print(lines.map((l) => [l.id, l.text, l.source_ids]));

/** 요청의 확인이 풀리는지 보는 지문 */
export const printAsks = ({asks, questions, sources, reference_ok}: Asks) => print(asks.map(({id, raw, exclude, must, use, edited, refined}) => [id, raw, exclude, must, use, edited, refined?.sentence ?? null]), questions.map((q) => [q.id, q.answer]), sources, reference_ok);
/** 요청을 다듬을 때 본 것 */
export const printAsk = ({raw, exclude, must}: Pick<Asks['asks'][number], 'raw' | 'exclude' | 'must'>) => print(raw, exclude, must);
/** 적은 말이 바뀐 요청의 다듬은 문장과 질문은 없는 것으로 본다. 저장한 파일에는 남겨 두어, 되돌리면 다시 쓴다 */
export function readAsks(project: string): Asks {
  const saved = readPart(project, 'asks'), asks = saved.asks.map((a) => (a.refined && a.refined.from !== printAsk(a) ? {...a, refined: null} : a));
  return {...saved, asks, questions: saved.questions.filter((q) => asks.some((a) => a.id === q.ask_id && a.refined))};
}
/** 무엇을 보고 자료를 골랐는지. 찾았지만 없는 장면에도 적는다 */
export const printPick = (s: Pick<Scene, 'text' | 'shows' | 'must_match' | 'avoid'>) => print(s.text, s.shows, s.must_match, s.avoid);
/** 화면 검토가 본 것 */
export const printShown = (s: Pick<Scene, 'text' | 'pick'>) => print(s.text, s.pick);
/** 확인 완료를 누른 것 */
export const printKept = (s: Pick<Scene, 'text' | 'shows' | 'must_match' | 'avoid' | 'pick'>) => print(printPick(s), s.pick);

/** 장면 하나의 화면을 정하는 것 */
const printRow = (s: SceneIn) => print(s.id, s.text, s.pick, s.motion, s.transition, s.shift, s.start, s.focus, s.insert, s.caption);
/** 완성 영상에 들어가는 것 모두. 전체 미리보기를 본 것과 만든 영상이 지금 것인지 본다 */
const printFilm = ({project, voice, media, template}: Parts, rows: SceneIn[], lines: {id: string; start: number; seconds: number}[], total: number) => {
  const used = new Set(rows.flatMap((s) => [s.pick, s.insert?.media]));
  return print(project.format, template, total, lines.map((l) => [l.id, l.start, l.seconds, voice.lines.find((v) => v.line_id === l.id)?.out.from]), rows.map(printRow), media.media.filter((m) => used.has(m.id)).map((m) => [m.id, m.sha256, m.credit]));
};

/** 성우 AI가 읽을 글. 문장만의 발음이 먼저고, 없으면 "앞으로도 이렇게 읽기"를 적용한다 */
export const readingOf = (line: Pick<Line, 'text' | 'read_as'>, readings: {from: string; to: string}[]) => line.read_as ?? readings.reduce((text, r) => text.replaceAll(r.from, r.to), line.text);

/* ───────── 대본 ───────── */

/** 문장마다 남은 일. source 근거가 없음, fix 검토에서 고칠 곳, check 사실 확인을 누르지 않음 */
export function needOf(line: Line, materials: Research['materials'], issues: NonNullable<Reviews['script']>['issues']): 'source' | 'fix' | 'check' | null {
  if ((/\d/.test(line.text) || line.kind === 'fact') && !line.source_ids.some((id) => materials.some((m) => m.id === id))) return 'source';
  if (issues.some((i) => i.target_id === line.id && i.severity === 'must_fix' && i.closed === null)) return 'fix';
  return line.source_ids.length > 0 && line.kind === 'fact' && line.checked !== printCheck(line, materials) ? 'check' : null;
}

/* ───────── 장면 ───────── */

/** 이 문장의 장면. 나눈 글이 지금 문장과 다르면 다시 나눠야 하므로 null이다 */
export function scenesOf(line: Pick<Line, 'id' | 'text'>, scenes: Scene[]): Scene[] | null {
  const own = scenes.filter((s) => s.line_id === line.id);
  return own.length > 0 && (own[0]!.from === print(line.text) || plain(own.map((s) => s.text).join('')) === plain(line.text)) ? own : null;
}
/** 직접 바꾸거나 확인한 장면. AI가 다시 고르지 않는다 */
export const isLocked = (s: Scene) => s.pick_by === 'user' || s.kept !== null;

/** 저절로 골라도 되는 자료인가. 이용 조건을 모르거나 물어봐야 하는 것은 여기서 빠진다 */
type Terms = Pick<Media['media'][number], 'use' | 'allowed' | 'source' | 'title' | 'description' | 'author'>;
export const allowed = (m: Terms) => m.allowed || useNow(m) !== 'ask';
/** 이용 조건의 판단. 이 규칙이 없던 때에 저장한 NASA 자료도 적힌 글로 다시 본다 */
export const useNow = (m: Omit<Terms, 'allowed'>) => (m.source === 'nasa' && isHeld(m.title, m.description, m.author) ? 'ask' : m.use);
/** 이미 찾아 둔 자료 가운데 이 장면의 말이 제목이나 설명에 있는 것. 많이 겹치는 것과 담아 둔 것이 먼저다 */
export function fromLibrary(scene: Pick<Scene, 'must_match' | 'queries'>, media: Media['media']) {
  const words = [...new Set([...scene.must_match, ...scene.queries.map((q) => q.q)].flatMap((x) => x.toLowerCase().split(/\s+/)).filter((w) => w.length > 1))];
  return media.filter((m) => m.relation !== 'off').map((m) => {
    const about = `${m.title} ${m.description}`.toLowerCase();
    return {m, score: words.filter((w) => about.includes(w)).length + (m.keep ? 0.5 : 0)};
  }).filter((x) => x.score >= 1).sort((a, b) => b.score - a.score).map((x) => x.m);
}

/** 이 장면을 확인해야 하는 까닭. 확인할 것이 없으면 null */
export function whyCheck(s: Scene, media: Media['media'], review: Reviews['scenes'], /** 이 클립이 나오는 초. 앞 장면에서 이어지면 null */ seconds: number | null): string | null {
  const m = media.find((x) => x.id === s.pick);
  if (!m) return s.pick_from ? s.reason || '조건에 맞는 자료가 없습니다' : null;
  if (!allowed(m)) return '이용 조건을 확인해야 하는 자료입니다';
  // 짧은 클립으로는 영상을 만들 수 없어 확인 완료로 넘기지 않는다
  if (m.kind === 'clip' && m.seconds && seconds !== null && !fitClip(m.seconds, s.start, seconds).enough) return '영상 클립이 장면보다 짧습니다';
  if (s.kept === printKept(s)) return null;
  if (s.pick_from !== printPick(s)) return '대사나 찾을 조건이 바뀌었습니다';
  if (s.reviewed === printShown(s) && review) {
    const issue = review.issues.find((i) => i.target_id === s.id && i.severity === 'must_fix' && i.closed === null), human = review.for_human.find((h) => h.target_id === s.id);
    if (issue ?? human) return (issue ?? human)!.reason;
    // 어느 장면을 모르는지 따로 적지 않았으면 그 항목에서 본 장면을 모두 확인한다
    const unsure = review.results.find((r) => r.verdict === 'cannot_tell' && r.evidence.some((e) => e.target_id === s.id) && !review.issues.some((i) => i.check_id === r.check_id) && !review.for_human.length);
    if (unsure) return unsure.reason;
  }
  return s.sure ? null : s.reason || '맞는 자료인지 확인해 주세요';
}

/** 꼭 고치지 않아도 되는 것: 검토 AI의 제안, 다른 장면과 같거나 비슷한 자료 */
function tipsOf(s: Scene, before: (Scene | undefined)[], media: Map<string, Media['media'][number]>, review: Reviews['scenes']) {
  const mine = media.get(s.pick ?? '');
  if (!mine || s.kept === printKept(s)) return [];
  const tips = s.reviewed === printShown(s) ? (review?.issues ?? []).filter((i) => i.target_id === s.id && i.severity === 'suggest' && i.closed === null).map((i) => ({reason: i.reason, fix: i.fix})) : [];
  const i = before.findIndex((b) => { const other = media.get(b?.pick ?? ''); return other && (other.id === mine.id || sameShoot(mine, other)); });
  return i < 0 ? tips : [...tips, {reason: `${i + 1}번 장면과 ${before[i]!.pick === mine.id ? '같은 자료입니다' : '같은 때 같은 곳에서 찍은 비슷한 자료입니다'}`, fix: '되풀이되는 느낌이 들면 다른 자료로 바꿔 주세요.'}];
}
/** 만든 사람과 날짜가 같고 제목의 낱말이 절반 넘게 겹치면 한자리에서 찍은 것으로 본다 */
function sameShoot(a: Media['media'][number], b: Media['media'][number]) {
  if (a.kind !== b.kind || a.source !== b.source || !a.author || a.author !== b.author || !a.date || a.date !== b.date) return false;
  const [x, y] = [a, b].map((m) => new Set(m.title.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []));
  return x!.size > 0 && [...x!].filter((w) => y!.has(w)).length * 2 > Math.min(x!.size, y!.size);
}

/** 화면에 보일 장면의 차례와 시각. 아직 나누지 않은 문장은 한 장면으로 보인다 */
export function timelineOf({script, scenes}: Pick<Parts, 'script' | 'scenes'>, {lines, total}: {lines: {id: string; start: number; seconds: number}[]; total: number}) {
  const whole = (l: Line): SceneIn => ({id: `${l.id}a`, line_id: l.id, text: l.text, pick: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}});
  const rows = script.lines.flatMap((l): SceneIn[] => scenesOf(l, scenes.scenes) ?? [whole(l)]);
  return {rows, timeline: buildTimeline(script.lines.map((l, i) => ({id: l.id, text: l.text, start: lines[i]!.start, seconds: lines[i]!.seconds})), total, rows)};
}

function boardOf(parts: Parts, lines: {id: string; start: number; seconds: number}[], total: number) {
  const {scenes, media, reviews, project: {confirmed: {watched}}} = parts, {rows, timeline: {scenes: timed}} = timelineOf(parts, {lines, total});
  const saved = new Map(scenes.scenes.map((s) => [s.id, s])), runs = new Map(runsOf(timed).map((r) => [r.id, r])), byId = new Map(media.media.map((m) => [m.id, m]));
  const now = timed.map(({id, text}) => { const s = saved.get(id); return s?.text === text ? s : undefined; }), prints = new Map(rows.map((s) => [s.id, printRow(s)]));
  const shown = new Set<string>();
  const board = timed.map(({id, line_id, text, from, frames}, i) => {
    const known = now[i], run = runs.get(id);
    // 조사하면서 찾은 자료. 장면마다 다른 것을 보인다
    const near = known && !known.pick && known.method === 'find' ? fromLibrary(known, media.media).find((m) => m.thumb && allowed(m) && !shown.has(m.id)) : undefined;
    if (near) shown.add(near.id);
    return {id, line_id, text, start: from / FPS, seconds: frames / FPS, /** 찾기를 마쳤다 */ searched: known?.pick_from != null, near: near?.id ?? null, why: known ? whyCheck(known, media.media, reviews.scenes, run ? run.frames / FPS : null) : null,
      tips: known ? tipsOf(known, run ? now.slice(0, i) : [], byId, reviews.scenes) : [],
      /** 앞 장면의 자료가 이어진다 */ continues: !run,
      /** 자료를 바꾸거나 확인할 때 적을 지문 */ picked: known ? printPick(known) : null, print: known ? printKept(known) : null,
      /** 전체 미리보기를 본 뒤에 바뀌었다 */ changed: watched !== null && watched.scenes[id] !== prints.get(id)};
  });
  return {board, prints: Object.fromEntries(prints), film: printFilm(parts, rows, lines, total)};
}

export function viewOf(parts: Parts) {
  const {project, research, script, voice, reviews, asks} = parts;
  const {readings} = readSettings(), issues = reviews.script?.issues ?? [], {speaker, speed, gap} = project.voice;
  const voices = new Map(voice.lines.map((v) => [v.line_id, v]));
  const read = script.lines.map((line) => {
    const v = voices.get(line.id), take = v?.takes.find((t) => t.id === v.take), text = readingOf(line, readings);
    // 음성의 파일이 바뀌기 전에도 길이를 알 수 있게 속도로 어림한다
    return {line, letters: letters(line.text), stale: take ? take.from !== printVoice(text, speaker) : null, seconds: take ? take.seconds / speed : null};
  });
  // 한 번이라도 더빙했으면 그 목소리로 잰 속도로 나머지를 어림한다
  const done = read.filter((r) => r.stale === false), time = done.reduce((n, r) => n + r.seconds!, 0);
  const pace = time > 0 ? done.reduce((n, r) => n + r.letters, 0) / time : CHARS_PER_SECOND * speed;
  const {lines: timed, total} = timesOf(read.map((r) => ({...r, seconds: r.stale === false ? r.seconds! : Math.max(1, r.letters / pace), gap: r.line.gap ?? gap})));
  const lines = timed.map(({line, stale, start, seconds}) => ({
    id: line.id, start, seconds, need: needOf(line, research.materials, issues), voice: stale === null ? ('none' as const) : stale ? ('stale' as const) : ('ok' as const),
  }));
  const ids = new Set(script.lines.map((l) => l.id)), count = (need: string) => lines.filter((l) => l.need === need).length, from = printScript(script.lines);
  const {board, prints, film} = boardOf(parts, lines, total);
  return {
    lines, total, letters: read.reduce((n, r) => n + r.letters, 0),
    /** 문장마다 쓰는 음성 파일의 지문. 바뀌면 화면이 새 음성을 받는다 */
    sounds: Object.fromEntries(voice.lines.map((v) => [v.line_id, v.out.from])),
    /** 음성이 없는 문장이 있어 시각이 어림값이다 */
    guess: lines.some((l) => l.voice !== 'ok'),
    /** 화면이 고친 목록을 보낼 때 함께 돌려주는 지문. 그 사이 바뀌었는지 본다 */
    prints: {lines: print(script.lines), sections: print(script.sections), asks: print(asks.asks)},
    left: {source: count('source'), check: count('check'), fix: issues.filter((i) => i.severity === 'must_fix' && i.closed === null && (!ids.has(i.target_id) || lines.some((l) => l.id === i.target_id && l.need === 'fix'))).length},
    confirmed: script.lines.length > 0 && project.confirmed.script?.from === from,
    board,
    /** 지금 만들면 나올 영상의 지문과 장면마다의 지문 */
    film: {from: film, scenes: prints}, watched: project.confirmed.watched?.from === film,
    /** 요청과 검색 내용을 확인했다 */
    asked: project.confirmed.asks?.from === printAsks(asks),
    dubbed: lines.length > 0 && lines.every((l) => l.voice === 'ok'),
    stale: {
      research: research.from !== null && research.from !== printTopic(project),
      outline: script.outline_from !== null && script.outline_from !== printDirection(research, project.direction),
    },
    scenes: Math.round(project.target_seconds / averageSeconds(project.style)),
  };
}
/** 영상에 쓴 자료의 출처. 만든 사람과 이용 조건을 빠짐없이 적는다 */
export function creditsOf({media, research}: Pick<Parts, 'media' | 'research'>, board: {start: number}[], scenes: {pick: string | null; insert: {media: string} | null}[]): Credit[] {
  const seen = new Map<string, number[]>();
  scenes.forEach((s, i) => { for (const id of [s.pick, s.insert?.media]) if (id) seen.set(id, [...new Set([...(seen.get(id) ?? []), i + 1])]); });
  return [...seen].flatMap(([id, at]) => {
    const m = media.media.find((x) => x.id === id);
    if (!m) return [];
    const card = m.drawn && 'source_id' in m.drawn ? m.drawn.source_id : null, by = m.author?.replace(/^(.+?) \1$/, '$1') ?? null, cc = /^CC BY(-SA)? (\d\.\d)/.exec(m.license);
    return [{
      id, scenes: at, starts: at.map((n) => board[n - 1]!.start), title: m.title, source: m.source, license: m.license, license_url: cc ? `https://creativecommons.org/licenses/by${(cc[1] ?? '').toLowerCase()}/${cc[2]}/` : m.license === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : null,
      by: m.kind === 'map' ? 'Natural Earth 지도 자료' : m.drawn ? (research.materials.find((x) => x.id === card)?.publisher ?? m.credit) : m.source === 'mine' ? m.credit || null : !by || /^unknown/i.test(by) ? '만든 사람이 적혀 있지 않음' : by,
      url: m.page_url,
    }];
  });
}
const PLACES = {commons: 'Wikimedia Commons', nasa: 'NASA', pixabay: 'Pixabay', mine: '내 파일', made: '직접 제작'} as const;
/** 설명 끝에 붙이거나 파일로 받는 출처 */
export const creditText = (credits: Credit[]) => ['자료 출처', ...credits.map((c) => `${c.scenes.map((n) => `${n}번`).join(', ')} 장면: ${[c.title, c.by, PLACES[c.source], c.license === PLACES[c.source] ? null : c.license].filter(Boolean).join(' / ')}${[c.url, c.license_url].filter(Boolean).map((u) => ` ${u}`).join('')}`), '사진과 영상은 화면에 맞게 자르고 색을 보정했습니다.'].join('\n');

export type View = ReturnType<typeof viewOf>;

/** 음성의 지문. 모델이나 읽는 설정을 바꾸면 VOICE를 고친다 */
export const VOICE = {model: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11', speed: 1.1, numSteps: 8, edge: 0.04};
export const printVoice = (text: string, speaker: number) => print(VOICE, speaker, text);

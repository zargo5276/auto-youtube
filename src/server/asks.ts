import {checkAsks, checkShots} from '../ai/checks.ts';
import {message} from '../ai/message.ts';
import type {Asks, Reviews, Script} from '../schema.ts';
import {averageSeconds, CHARS_PER_SECOND} from '../style.ts';
import {ask} from './connect/ask.ts';
import type {Source} from './connect/found.ts';
import {wordsOf} from './drawn.ts';
import {AppError, editPart, patchProject, print, readPart, readProject} from './files.ts';
import type {Work} from './jobs.ts';
import {lookAt, PARTS, picture, pickScenes} from './pick.ts';
import {AT_ONCE, cardsFor, mediaFor, sourcesOf, splitScenes, twice, usable, withoutMood} from './story.ts';
import {isLocked, partsOf, printAsk, printAsks, printPick, printShown, readAsks, viewOf, type Scene} from './view.ts';

/** 자료 요청: 적은 말을 다듬고, 확인을 받아, 장면마다 자료를 찾는다. 이용자가 적은 말(raw)은 바꾸지 않는다 */

type Ask = Asks['asks'][number];
export type SentAsk = Pick<Ask, 'scope' | 'target' | 'raw' | 'exclude' | 'must' | 'use' | 'edited'>;
/** 한 자리에 요청은 하나라 자리가 곧 번호다 */
export const askId = ({scope, target}: Pick<Ask, 'scope' | 'target'>) => (target === null ? scope : `${scope}-${target}`);

export function saveAsks(id: string, from: string, sent: SentAsk[]) {
  return editPart(id, 'asks', (old) => {
    if (print(readAsks(id).asks) !== from) throw new AppError('changed', '다른 곳에서 요청이 바뀌었습니다', '바뀐 요청을 확인한 뒤 다시 고쳐 주세요.');
    if (sent.some((a) => (a.scope === 'video') !== (a.target === null)) || new Set(sent.map(askId)).size !== sent.length) throw new AppError('bad_input', '보낸 요청의 형식이 올바르지 않습니다', '화면을 새로 고쳐 주세요.');
    const asks = sent.filter((a) => a.raw.trim() || a.exclude.trim()).map((a): Ask => {
      const before = old.asks.find((x) => x.id === askId(a)), same = before !== undefined && [printAsk(before), before.refined?.from].includes(printAsk(a));
      // 적은 말이 바뀌면 다듬거나 직접 고친 문장은 맞지 않는다
      if (!same) return {...a, id: askId(a), refined: before?.refined ?? null, use: a.use === 'raw' ? 'raw' : 'refined', edited: null};
      return {...before, ...a, use: a.use === 'edited' && !a.edited?.trim() ? 'refined' : a.use, edited: a.use === 'edited' ? a.edited : null};
    });
    return {asks, questions: old.questions.filter((q) => asks.some((a) => a.id === q.ask_id))};
  });
}
/** 이전 대본의 요청을 지금 장면이나 구간에 붙이거나(to) 지운다(null). 이미 요청이 있는 자리는 덮지 않는다 */
export function moveOld(id: string, old: string, to: Pick<Ask, 'scope' | 'target'> | null) {
  const {scenes} = readPart(id, 'scenes'), {sections} = readPart(id, 'script');
  if (to && !(to.scope === 'phrase' ? scenes : to.scope === 'section' ? sections : []).some((x) => x.id === to.target)) throw new AppError('not_found', '붙일 장면이 없습니다', '화면을 새로 고쳐 주세요.');
  editPart(id, 'asks', (now) => {
    const row = now.old.find((o) => o.id === old), rest = now.old.filter((o) => o.id !== old);
    if (!row) throw new AppError('not_found', '없는 요청입니다', '화면을 새로 고쳐 주세요.');
    if (!to) return {old: rest};
    if (now.asks.some((a) => a.id === askId(to))) throw new AppError('bad_input', '그 자리에는 이미 요청이 있습니다', '그 요청을 먼저 고치거나 지워 주세요.');
    return {old: rest, asks: [...now.asks, {...to, id: askId(to), raw: row.raw, exclude: row.exclude, must: row.must, refined: null, use: 'refined' as const, edited: null}]};
  });
}
export const waitsRefine = ({asks}: Asks) => asks.some((a) => a.refined === null && a.use !== 'raw');

/* ───────── 요청 다듬기 ───────── */

export async function runRefine(work: Work) {
  const {project: id, signal} = work;
  ready(id);
  await splitScenes(work);
  const sent = readAsks(id).asks;
  if (!waitsRefine(readAsks(id))) return;
  work.step('요청과 대본 비교');
  const {title} = readProject(id), {materials} = readPart(id, 'research'), {sections} = readPart(id, 'script'), rows = sceneRows(id), asks = readAsks(id);
  const given = {
    title, sources: sourcesOf(asks), asks: sent.map(({id: a, scope, target, raw, exclude, must}) => ({id: a, scope, target, raw, exclude, must})),
    sections: sections.map((s) => ({id: s.id, name: s.name, phrases: rows.filter((r) => r.section === s.id).map(({scene: {id: p, text, shows}}) => ({id: p, text, shows}))})),
  };
  const {answer, failed} = await twice(
    (note) => ask('asks', message(given, {materials: cardsFor(materials)}, `자료 요청을 다듬는다.${note}`), {project: id, signal}),
    (a) => checkAsks(a, sent),
  );
  const known = new Set(rows.map((r) => r.scene.id));
  editPart(id, 'asks', (now) => {
    const fresh = new Set<string>();
    const made = now.asks.map((a): Ask => {
      const was = sent.find((x) => x.id === a.id), got = answer.asks.find((x) => x.id === a.id);
      // 다듬는 사이에 고친 요청과 이미 다듬은 요청은 그대로 둔다
      if (!was || !got || a.refined?.from === printAsk(a) || printAsk(was) !== printAsk(a)) return a;
      fresh.add(a.id);
      const {id: _, ...rest} = got;
      return {...a, refined: {...rest, affects: rest.affects.filter((x) => known.has(x)), from: printAsk(a)}};
    });
    const kept = now.questions.filter((q) => !fresh.has(q.ask_id)), next = answer.questions.filter((q) => fresh.has(q.ask_id) && q.options.length > 1 && q.options.some((o) => o.label === q.recommended)).slice(0, Math.max(0, 3 - kept.length));
    let n = kept.reduce((most, q) => Math.max(most, Number(q.id.slice(1)) || 0), 0);
    return {asks: made, questions: [...kept, ...next.map((q) => ({...q, id: `q${++n}`, answer: null}))]};
  });
  const left = readAsks(id);
  if (left.asks.some((a) => a.refined === null && a.use !== 'raw' && sent.some((x) => x.id === a.id && printAsk(x) === printAsk(a)))) throw failed ?? new AppError('broken', '요청을 모두 정리하지 못했습니다', '다시 시도하거나 원래 문장 그대로 검색해 주세요.');
}
export const ready = (id: string) => {
  const view = viewOf(partsOf(readProject(id)));
  if (!view.confirmed || !view.dubbed) throw new AppError('not_ready', '대본 확정과 더빙이 끝나지 않았습니다', '대본 단계를 먼저 마쳐 주세요.');
};
/** 지금 대본에 쓰이는 장면을 차례대로 */
export function sceneRows(id: string): {scene: Scene; section: string}[] {
  const {lines} = readPart(id, 'script'), {scenes} = readPart(id, 'scenes');
  return lines.flatMap((l) => scenes.filter((s) => s.line_id === l.id).map((scene) => ({scene, section: l.section_id})));
}

/* ───────── 확인 ───────── */

export function confirmAsks(id: string) {
  ready(id);
  const asks = readAsks(id), {confirmed} = readProject(id);
  if (waitsRefine(asks)) throw new AppError('not_ready', '정리하지 않은 요청이 있습니다', '검색 내용 확인을 먼저 눌러 주세요.');
  if (!sourcesOf(asks).length) throw new AppError('not_ready', '찾을 곳이 없습니다', '찾을 곳을 하나 이상 골라 주세요.');
  return patchProject(id, {confirmed: {...confirmed, asks: {at: new Date().toISOString(), from: printAsks(asks)}}});
}

/* ───────── 찾기 ───────── */

export async function runFind(work: Work) {
  const {project: id, options: {scenes: only, without = []}} = work;
  if (readProject(id).confirmed.asks?.from !== printAsks(readAsks(id))) throw new AppError('not_ready', '검색할 내용을 확인하지 않았습니다', '검색 내용을 확인한 뒤 자료 검색을 눌러 주세요.');
  await splitScenes(work);
  await applyAsks(work);
  const sources = sourcesOf(readAsks(id)).filter((s) => !without.includes(s));
  // 찾은 조건이 그대로인 장면은 건너뛴다. 그래서 멈춘 뒤에 이어서 할 수 있다
  const left = (again: boolean) => sceneRows(id).map((r) => r.scene).filter((s) => !isLocked(s) && (only && !again ? only.includes(s.id) : s.pick_from !== printPick(s) && (!only || only.includes(s.id)))).map((s) => s.id);
  // 자료처가 바빠 찾아보지 못한 장면은 끝에 한 번 더 찾는다
  for (const again of [false, true]) {
    const todo = left(again);
    if (todo.length) await pickScenes(work, todo, sources);
  }
  await reviewScenes(work);
}

/** 이 장면에 걸리는 요청. 장면, 구간, 영상 전체 순이다 */
export function asksOn(scene: Scene, section: string, asks: Ask[]) {
  const hit = (a: Ask) => (a.scope === 'phrase' ? a.target === scene.id : a.scope === 'section' ? a.target === section : !a.refined?.affects.length || a.refined.affects.includes(scene.id));
  return (['phrase', 'section', 'video'] as const).flatMap((scope) => asks.filter((a) => a.scope === scope && hit(a)));
}
/** 적어 두고 아직 검색하지 않은 요청의 수. 직접 고른 장면에는 요청을 쓰지 않으므로 그런 장면만 남은 요청은 세지 않는다 */
export function unsearched({asks, script, scenes}: Pick<ReturnType<typeof partsOf>, 'asks' | 'script' | 'scenes'>, confirmed: boolean): number {
  const left = new Set(asks.asks.filter((a) => a.refined === null && a.use !== 'raw').map((a) => a.id));
  for (const s of scenes.scenes) {
    const line = script.lines.find((l) => l.id === s.line_id);
    if (!line || isLocked(s) || s.by === 'user') continue;
    const on = asksOn(s, line.section_id, asks.asks), mine = on.map((a) => meant(a, asks.questions));
    for (const a of on) if (!s.ask_ids.includes(a.id)) left.add(a.id);
    // 다듬은 문장을 고치면 번호는 같고 뜻이 다르다. 찾을 곳만 바꾼 것(API 키를 넣는 것도)은 요청이 바뀐 것이 아니다
    if (!confirmed && on.length && ![sourcesOf(asks), ['commons', 'nasa'], ['commons', 'nasa', 'pixabay']].some((from) => [true, false].some((ok) => s.asked === print(mine, from, ok)))) for (const a of on) left.add(a.id);
  }
  return left.size;
}
/** AI에게 넘기는 요청. 이용자가 고른 문장을 쓴다 */
export function meant(a: Ask, questions: Asks['questions']) {
  const {refined} = a, sentence = a.use === 'edited' ? a.edited! : a.use === 'raw' || !refined ? a.raw : refined.sentence, plain = a.use !== 'refined' || !refined;
  return {
    id: a.id, scope: a.scope, sentence, must: a.must, avoid: plain ? [a.exclude].filter(Boolean) : refined.avoid, ...(!plain && {must_match: refined.must_match, prefer: refined.prefer, media: refined.media}),
    choices: questions.filter((q) => q.ask_id === a.id).map((q) => ({question: q.text, answer: q.answer ?? q.recommended})),
  };
}

/** 요청이 걸린 장면만 찾을 것을 고친다. 직접 바꾸거나 확인한 장면은 건드리지 않는다 */
async function applyAsks(work: Work) {
  const free = (s: Scene) => !isLocked(s) && s.by !== 'user';
  await reshoot(work, needing(work.project).filter(({scene}) => free(scene)), (made) => editPart(work.project, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => { const m = made.find((x) => x.id === s.id); return m && free(s) && s.text === m.text ? {...s, ...conditionsOf(m)} : s; })})));
}
/** 요청이나 찾을 곳이 바뀌어 찾을 것을 다시 정할 장면 */
export function needing(id: string) {
  const asks = readAsks(id), sources = sourcesOf(asks);
  return sceneRows(id).flatMap(({scene, section}) => {
    const on = asksOn(scene, section, asks.asks), mine = on.map((a) => meant(a, asks.questions)), from = print(mine, sources, asks.reference_ok);
    const need = on.length || scene.asked !== null ? scene.asked !== from : (scene.want === 'reference' && !asks.reference_ok) || scene.queries.some((q) => !sources.includes(q.source)) || !scene.queries.length;
    return need ? [{scene, mine, from}] : [];
  });
}
const CONDITIONS = ['method', 'want', 'shows', 'must_match', 'prefer', 'avoid', 'media', 'queries', 'draw', 'hard', 'people', 'event', 'ask_ids', 'asked'] as const;
/** 찾을 것을 정하는 칸만 */
export const conditionsOf = (s: Scene) => Object.fromEntries(CONDITIONS.map((k) => [k, s[k]])) as Pick<Scene, (typeof CONDITIONS)[number]>;
/** 장면마다 찾을 것을 요청에 맞게 다시 쓴다. 한 묶음이 끝날 때마다 save를 부른다 */
export async function reshoot(work: Work, todo: ReturnType<typeof needing>, save: (made: Scene[]) => void) {
  const {project: id, signal} = work, asks = readAsks(id), {materials} = readPart(id, 'research'), {lines} = readPart(id, 'script'), sources = sourcesOf(asks), p = readProject(id), pace = averageSeconds(p), mood = p.brief?.tone.value;
  for (let i = 0; i < todo.length; i += AT_ONCE) {
    work.step('요청에 맞게 검색어 정리', i, todo.length);
    const group = todo.slice(i, i + AT_ONCE), used = [...new Map(group.flatMap((g) => g.mine).map((a) => [a.id, a])).values()];
    const {answer, failed} = await twice(
      (note) => ask('shots', message({
        pace: {seconds: pace, letters: Math.round(pace * CHARS_PER_SECOND)}, sources, reference_ok: asks.reference_ok, mood, lines: lines.filter((l) => group.some((g) => g.scene.line_id === l.id)).map(({id: l, kind, text, source_ids}) => ({id: l, kind, text, source_ids})),
        phrases: group.map(({scene: s, mine}) => ({id: s.id, line_id: s.line_id, text: s.text, method: s.method, want: s.want, shows: s.shows, must_match: s.must_match, prefer: s.prefer, avoid: s.avoid, media: s.media, queries: s.queries, draw: s.draw, people: s.people, event: s.event ?? s.want === 'real', asks: mine.map((a) => a.id)})),
        asks: used,
      }, {materials: cardsFor(materials), found: mediaFor(usable(id), true)}, `이미 나눈 장면의 찾을 것을 요청에 맞게 고친다. 장면마다 asks에 적힌 요청만 따른다.${note}`), {project: id, signal}),
      (a) => checkShots({...a, phrases: a.phrases.map((p) => ({...p, line_id: p.id}))}, group.map((g) => g.scene), materials, mood, p.topic),
    );
    save(group.flatMap(({scene: s, mine, from}): Scene[] => {
      const got = answer.phrases.find((p) => p.id === s.id);
      if (!got) return [];
      const {id: _, line_id: __, text: ___, ...rest} = withoutMood(got, mood, `${p.topic}\n${s.text}`);
      return [{...s, ...rest, queries: rest.queries.filter((q) => sources.includes(q.source)), ask_ids: mine.map((a) => a.id), asked: from}];
    }));
    if (failed && group.some((g) => !answer.phrases.some((p) => p.id === g.scene.id))) throw failed;
  }
}

/* ───────── 화면 검토 ───────── */

const REVIEW_AT_ONCE = 8;
/** 고른 AI와 따로, 확인이 필요하다고 한 장면과 실제 사람·사건·장소의 장면과 직접 만든 화면을 다시 본다 */
async function reviewScenes({project: id, signal, step}: Work) {
  const {board} = viewOf(partsOf(readProject(id))), {materials} = readPart(id, 'research'), asks = readAsks(id), sections: Script['lines'] = readPart(id, 'script').lines;
  const todo = sceneRows(id).filter(({scene: s}) => s.pick && !isLocked(s) && s.reviewed !== printShown(s) && (!s.sure || s.want === 'real' || s.method === 'draw'));
  for (let i = 0; i < todo.length; i += REVIEW_AT_ONCE) {
    step('고른 자료 검토', i, todo.length);
    const {media} = readPart(id, 'media'), group = [];
    for (const {scene, section} of todo.slice(i, i + REVIEW_AT_ONCE)) {
      const m = media.find((x) => x.id === scene.pick);
      if (!m) continue;
      const look = m.drawn ? null : await lookAt(id, m, board.find((b) => b.id === scene.id)?.seconds ?? 3, scene.start);
      if (m.drawn || look) group.push({scene, section, m, look});
    }
    if (!group.length) continue;
    const given = {scenes: group.map(({scene: s, section}) => ({id: s.id, text: s.text, before: near(sections, s.line_id, -1), after: near(sections, s.line_id, 1), want: s.want, asks: asksOn(s, section, asks.asks).map((a) => meant(a, asks.questions).sentence)}))};
    const about = {media: group.map(({scene, m}) => ({scene: scene.id, kind: m.kind, title: m.title, description: m.description.slice(0, 500), date: m.date, ...(m.drawn && {drawn: wordsOf(m, materials)})}))};
    const pictures = group.flatMap(({scene, look}) => (look?.images ?? []).flatMap((data, n, all) => picture(`장면 ${scene.id}${all.length > 1 ? ` / ${PARTS[n]}` : ''}`, data))), ids = group.map((g) => g.scene.id);
    const {answer, failed} = await twice(
      (note) => ask('review-scenes', [...pictures, {type: 'text', text: message(given, about, `고른 화면을 검토한다. 직접 만든 화면(drawn)은 그림 대신 화면에 적힌 글(screen)과 원문(source)으로 본다.${note}`)}], {project: id, signal}),
      (a) => ids.filter((x) => !a.results.some((r) => r.evidence.some((e) => e.target_id === x))).map((x) => `${x}: 검토에서 빠졌다`),
    );
    // 다시 받지 못했으면 답에 있는 장면만 검토한 것이다
    const got = failed ? ids.filter((x) => answer.results.some((r) => r.evidence.some((e) => e.target_id === x))) : ids;
    const at = new Date().toISOString(), seen = new Map(group.filter(({scene}) => got.includes(scene.id)).map(({scene}) => [scene.id, printShown(scene)]));
    editPart(id, 'reviews', ({scenes: old}) => ({scenes: merge(old, {at, from: print([...seen]), results: answer.results, for_human: answer.for_human.filter((h) => seen.has(h.target_id)), issues: answer.issues.filter((x) => seen.has(x.target_id)).map((x) => ({...x, closed: null, seen: seen.get(x.target_id)!}))}, new Set(got))}));
    editPart(id, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => (seen.get(s.id) === printShown(s) ? {...s, reviewed: printShown(s)} : s))}));
    if (failed && got.length < ids.length) throw failed;
  }
}
const near = (lines: Script['lines'], id: string, by: number) => lines[lines.findIndex((l) => l.id === id) + by]?.text;
type Reviewed = NonNullable<Reviews['scenes']>;
/** 다시 본 장면의 앞선 결과는 새 결과로 바꾼다 */
function merge(old: Reviewed | null, next: Reviewed, again: Set<string>): Reviewed {
  if (!old) return next;
  const results = old.results.map((r) => ({...r, evidence: r.evidence.filter((e) => !again.has(e.target_id))})).filter((r) => r.evidence.length);
  return {...next, results: [...results, ...next.results], issues: [...old.issues.filter((i) => !again.has(i.target_id)), ...next.issues], for_human: [...old.for_human.filter((h) => !again.has(h.target_id)), ...next.for_human]};
}

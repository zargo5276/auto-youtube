import type {Trials} from '../schema.ts';
import {conditionsOf, needing, ready, reshoot, waitsRefine} from './asks.ts';
import {AppError, editPart, patchProject, print, readPart, readProject} from './files.ts';
import type {Work} from './jobs.ts';
import {dropUnused} from './media.ts';
import {pickScenes} from './pick.ts';
import {sourcesOf} from './story.ts';
import {isLocked, printAsks, printPick, readAsks, type Scene} from './view.ts';

/**
 * 이미 자료를 찾은 뒤에 요청을 바꾸면, 걸리는 장면의 찾을 것과 자료를 전과 후로 보이고 고른 장면만 바꾼다 (docs/28 조각 10).
 * 바꾸기 전까지는 trials.json에만 적는다. 1단계는 찾을 것만 다시 쓰고, 2단계는 고른 장면의 자료를 다시 찾는다.
 */

/** 비교한 뒤에 장면이 바뀌었는지 본다. 모양만 고친 것은 바뀐 것이 아니다 */
const printScene = (s: Scene) => print(s.text, conditionsOf(s), s.pick, s.kept, s.pick_by);
/** 이용자가 고르거나 확인하거나 나눈 장면. 체크를 빼 두고 까닭을 보인다 */
const isOwn = (s: Scene) => isLocked(s) || s.by === 'user';
const shownOf = (s: Scene) => { const {ask_ids: _, asked: __, ...rest} = conditionsOf(s); return print(rest); };

/** 요청이 걸리지만 아직 비교하지 않은 장면. 중간에 멈추면 남는다 */
const leftOf = (project: string, rows: Trials['scenes']) => needing(project).filter(({scene}) => isSearched(scene) && !rows.some((r) => r.id === scene.id));
/** 비교하면서 받은 것 가운데 남은 비교에서 쓰지 않는 것을 정리한다. 전부터 있던 파일은 건드리지 않는다 */
function tidy(id: string) {
  const {got, scenes} = readPart(id, 'trials'), shown = new Set(scenes.flatMap((r) => r.draft.candidates.map((c) => c.media)));
  dropUnused(id, got.filter((m) => !shown.has(m)));
  editPart(id, 'trials', () => ({got: got.filter((m) => shown.has(m))}));
}

/** 화면이 읽는 것 */
export function trialsOf(project: string, scenes: Scene[]) {
  const {from, scenes: rows, undo} = readPart(project, 'trials'), fresh = from !== null && from === printAsks(readAsks(project));
  return {
    /** 비교한 뒤에 요청이 바뀌지 않았다 */ fresh, /** 아직 비교하지 않은 장면의 수. 이것이 있으면 적용하지 않고 이어서 한다 */ left: fresh ? leftOf(project, rows).length : 0,
    rows: rows.flatMap((r) => { const s = scenes.find((x) => x.id === r.id); return s ? [{id: r.id, draft: r.draft, found: r.found, own: isOwn(s), /** 찾을 것이 정말 달라졌다 */ changed: shownOf(s) !== shownOf(r.draft), stale: printScene(s) !== r.was}] : []; }),
    undo: undo.filter((u) => scenes.some((s) => s.id === u.before.id && printScene(s) === u.after)).length,
  };
}
/** 요청을 바꾸면 전후를 볼 장면이 있는가. 아직 찾지 않은 장면은 그냥 찾는다 */
export const isSearched = (s: Scene) => s.pick !== null || s.pick_from !== null;

export async function runCompare(work: Work) {
  const {project: id, options: {scenes: only}} = work;
  ready(id);
  const asks = readAsks(id), from = printAsks(asks);
  if (waitsRefine(asks)) throw new AppError('not_ready', '정리하지 않은 요청이 있습니다', '검색 내용 확인을 먼저 눌러 주세요.');
  if (!sourcesOf(asks).length) throw new AppError('not_ready', '찾을 곳이 없습니다', '찾을 곳을 하나 이상 골라 주세요.');
  if (!only) {
    work.step('바뀔 장면 확인');
    const {scenes} = readPart(id, 'scenes'), old = readPart(id, 'trials'), same = (r: Trials['scenes'][number]) => { const s = scenes.find((x) => x.id === r.id); return old.from === from && s !== undefined && printScene(s) === r.was; };
    // 멈춘 뒤에 이어서 하면 이미 정한 장면은 다시 하지 않는다
    const kept = old.scenes.filter(same), todo = leftOf(id, kept);
    editPart(id, 'trials', () => ({from, scenes: kept}));
    tidy(id);
    await reshoot(work, todo, (made) => editPart(id, 'trials', (t) => ({scenes: [...t.scenes, ...made.map((draft) => ({id: draft.id, was: printScene(todo.find((x) => x.scene.id === draft.id)!.scene), draft, found: false}))]})));
    return;
  }
  const {scenes: rows, from: made} = readPart(id, 'trials'), todo = rows.filter((r) => only.includes(r.id) && !r.found).map((r) => r.id);
  if (made !== from) throw stale();
  if (!todo.length) return;
  const filed = () => readPart(id, 'media').media.filter((m) => m.file).map((m) => m.id), had = new Set(filed());
  try {
    await pickScenes(work, todo, sourcesOf(asks), {
      // 직접 고른 자료를 바꿔 보는 것이라 잠그지 않은 장면으로 찾는다
      scenes: () => { const drafts = new Map(readPart(id, 'trials').scenes.map((r) => [r.id, r.draft])); return readPart(id, 'scenes').scenes.map((s) => { const d = drafts.get(s.id); return d ? {...d, kept: null, pick_by: d.pick_by && 'ai'} : s; }); },
      save: (scene, change) => void editPart(id, 'trials', (t) => ({scenes: t.scenes.map((r) => (r.id === scene ? {...r, found: change.pick_from === printPick(r.draft), draft: {...r.draft, ...change, kept: null}} : r))})),
    });
  } finally {
    editPart(id, 'trials', ({got}) => ({got: [...new Set([...got, ...filed().filter((m) => !had.has(m))])]}));
  }
}
const stale = () => new AppError('changed', '비교한 뒤에 자료 요청이 바뀌었습니다', '바뀔 장면을 다시 확인해 주세요.');

const moved = () => new AppError('changed', '비교한 뒤에 바뀐 장면이 있습니다', '아무것도 바꾸지 않았습니다. 바뀔 장면을 다시 확인해 주세요.');

const FOUND = ['candidates', 'pick', 'first_pick', 'pick_by', 'pick_from', 'sure', 'reason', 'start', 'focus', 'mark', 'reviewed', 'kept'] as const;
/** 고른 장면만 한 번에 바꾼다. 하나라도 그 사이 바뀌었으면 아무것도 바꾸지 않는다. 고르지 않은 장면은 조건도 자료도 그대로다 */
export function applyTrials(id: string, chosen: string[]) {
  const {from, scenes: rows} = readPart(id, 'trials'), {scenes} = readPart(id, 'scenes'), asks = readAsks(id), find = (x: string) => rows.find((r) => r.id === x), {confirmed} = readProject(id);
  if (from === null || from !== printAsks(asks)) throw stale();
  if (leftOf(id, rows).length) throw new AppError('not_ready', '아직 비교하지 않은 장면이 있습니다', '아무것도 바꾸지 않았습니다. 이어서 하기를 눌러 남은 장면을 확인해 주세요.');
  for (const x of chosen) {
    const r = find(x), s = scenes.find((y) => y.id === x);
    if (!r?.found || !r.draft.pick) throw new AppError('not_ready', '새 자료를 찾지 않은 장면이 있습니다', '새 자료를 찾은 장면만 골라 주세요.');
    if (!s) throw moved();
  }
  // 고르지 않은 장면도 바뀌었으면 요청을 본 것으로 적을 수 없어, 다음에 찾을 때 말없이 바뀐다
  if (rows.some((r) => { const s = scenes.find((y) => y.id === r.id); return s && printScene(s) !== r.was; })) throw moved();
  const undo: Trials['undo'] = [];
  editPart(id, 'scenes', () => ({scenes: scenes.map((s) => {
    const r = find(s.id);
    if (!r) return s;
    // 고르지 않은 장면은 이 요청을 따르지 않기로 한 것이다. 다음에 찾을 때 저절로 바뀌지 않게 요청을 본 것으로만 적는다
    const seen = {...s, ask_ids: r.draft.ask_ids, asked: r.draft.asked};
    if (!chosen.includes(s.id)) return seen;
    const next = {...s, ...conditionsOf(r.draft), ...Object.fromEntries(FOUND.map((k) => [k, r.draft[k]])), pick_by: 'ai' as const, kept: null} as Scene;
    undo.push({before: seen, after: printScene(next)});
    return next;
  })}));
  editPart(id, 'trials', () => ({from: null, scenes: [], undo}));
  tidy(id);
  patchProject(id, {confirmed: {...confirmed, asks: {at: new Date().toISOString(), from}}});
  return undo.length;
}
/** 방금 바꾼 장면을 한 번에 되돌린다. 그 뒤에 손댄 장면은 그대로 둔다 */
export function undoTrials(id: string) {
  const {undo} = readPart(id, 'trials');
  let count = 0;
  editPart(id, 'scenes', ({scenes}) => ({scenes: scenes.map((s) => {
    const u = undo.find((x) => x.before.id === s.id);
    if (!u || printScene(s) !== u.after) return s;
    count++;
    return {...s, ...conditionsOf(u.before), ...Object.fromEntries(FOUND.map((k) => [k, u.before[k]]))} as Scene;
  })}));
  if (!count) throw new AppError('changed', '되돌릴 장면이 없습니다', '바꾼 뒤에 고친 장면은 장면 화면에서 되돌려 주세요.');
  editPart(id, 'trials', () => ({undo: []}));
  return count;
}
/** 비교를 그만둔다. 요청은 그대로 있고 장면도 바뀌지 않는다 */
export function dropTrials(id: string) {
  editPart(id, 'trials', () => ({from: null, scenes: []}));
  tidy(id);
}

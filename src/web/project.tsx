import {createContext, useContext, useEffect, useRef, useState} from 'react';
import {briefStep, type Item} from '../brief.ts';
import {lookDiff, mergeLook, sceneDiff, withLook} from '../look.ts';
import {moneyText} from '../models.ts';
import {mergeEffects, mergeMusic, sameSpot} from '../sound.ts';
import type {BriefPatch, Edit, EditPatches, JobKind, JobOptions, LookPatch, ProjectPatch, SceneLook, SceneLookPatch, ScenePatch} from '../schema.ts';
import {act, ApiError, client, read, server, setProject, sorry, useJoined, type ProjectData} from './api.ts';
import {useAutosave, type SaveState} from './autosave.ts';
import {withoutSound} from './steps.ts';
import {isTour, viewOnly} from './tour.tsx';
import {toast} from './ui.tsx';

/** 영상 한 편의 화면들이 함께 쓰는 것: 자료, 저장, 되돌리기, AI에게 시키기 */

export type Page = 'topic' | 'brief' | 'directions' | 'outline' | 'script' | 'ask' | 'check' | 'compare' | 'scenes' | 'material' | 'edit' | 'play' | 'done' | 'shorts';
export type Line = ProjectData['script']['lines'][number];
export type Section = ProjectData['script']['sections'][number];
export type SentLine = Omit<Line, 'by' | 'kind'>;
export type SentSection = Omit<Section, 'by'>;
export type Scene = ProjectData['scenes']['scenes'][number];
export type SceneChange = ScenePatch & {id: string};
export type Media = ProjectData['media']['media'][number];
export type SentAsk = Parameters<(typeof server.projects)[':p']['asks']['one']['$patch']>[0]['json'];
/** 한 자리에 요청은 하나라 자리가 곧 번호다 */
export const askId = ({scope, target}: Pick<SentAsk, 'scope' | 'target'>) => (target === null ? scope : `${scope}-${target}`);
type AskRow = SentAsk & {id: string};
type EditJson = Parameters<(typeof server.projects)[':p']['edit']['$patch']>[0]['json'];
type Help = Parameters<(typeof server.projects)[':p']['help']['$post']>[0]['json'];

const sentLine = ({by: _, kind: __, ...l}: Line): SentLine => l, sentSection = ({by: _, ...s}: Section): SentSection => s;
const askRow = ({id, scope, target, raw, exclude, must, use, edited}: AskRow): AskRow => ({id, scope, target, raw, exclude, must, use, edited}), sentAsk = ({id: _, ...a}: AskRow): SentAsk => a;

/** 목록에서 바뀐 것만. row가 null이면 지운다. after는 새로 넣을 자리(그 줄의 뒤, null이면 맨 앞)다 */
type Patch<T> = {id: string; row: Partial<T> | null; after?: string | null}[];
/** 영상의 모양. 바뀐 칸만 담는다. 여러 장면과 간격을 함께 바꿔도 한 번에 되돌아간다 */
type SceneRow = {id: string; look?: SceneLookPatch | null} & Partial<Pick<Scene, 'motion' | 'transition' | 'shift'>>;
export type EditChange = Partial<Pick<Edit, 'template' | 'base'>> & {look?: LookPatch; pace_seconds?: number | null; scenes?: SceneRow[]; gaps?: {id: string; gap: number | null; /** 쉬는 자리로 늘리기 전의 간격 */ was?: number}[]} & EditPatches;
/** 보이던 것(data)에서 달라진 칸만 꺼낸다 */
export function changeFrom({edit, scenes}: Pick<ProjectData, 'edit' | 'scenes'>, {look, scenes: rows, gaps, music, effects}: {look?: Edit['look']; scenes?: ({id: string; look?: SceneLook | null} & Omit<SceneRow, 'look'>)[]; gaps?: EditChange['gaps']} & EditPatches): EditChange {
  return {...(look && {look: lookDiff(edit.look, look)}), ...(rows && {scenes: rows.map((row) => (row.look === undefined ? {...row, look: undefined} : {...row, look: sceneDiff(scenes.scenes.find((s) => s.id === row.id)?.look ?? null, row.look)}))}), ...(gaps && {gaps}), ...(music && {music}), ...(effects && {effects})};
}
/** 되돌릴 수 있는 것 하나. swap은 새로 쓰기 전의 대본과 맞바꾸기다 */
type Change = {project: ProjectPatch; /** 방향과 함께 바뀐 세부 항목 */ brief?: BriefPatch} | {lines: Patch<SentLine>} | {sections: Patch<SentSection>; order: string[] | null} | {asks: Patch<AskRow>} | {scenes: SceneChange[]} | {edit: EditChange} | {brief: BriefPatch} | {idea: {topic: string; hidden: boolean}} | {swap: true};

const SCENE = ['text', 'pick', 'pick_by', 'pick_from', 'sure', 'reason', 'kept', 'reviewed', 'motion', 'transition', 'look', 'shift', 'start', 'focus', 'mark', 'insert', 'caption', 'order'] as const;
/** to의 칸 가운데 from과 다른 것만 */
const sceneChange = (from: Scene, to: Partial<Scene>, id = from.id): SceneChange => ({id, ...Object.fromEntries(SCENE.filter((k) => k in to && JSON.stringify(to[k]) !== JSON.stringify(from[k])).map((k) => [k, to[k]]))});

/** from을 to로 만드는 데 필요한 것만 꺼낸다. 되돌릴 때 그 사이 다른 곳에서 바뀐 줄을 건드리지 않는다 */
function patchOf<T extends {id: string}>(from: T[], to: T[], skip: (keyof T)[] = []): Patch<T> {
  const gone = from.filter((x) => !to.some((y) => y.id === x.id)).map((x) => ({id: x.id, row: null}));
  return [...gone, ...to.flatMap((x, i): Patch<T> => {
    const old = from.find((y) => y.id === x.id);
    if (!old) return [{id: x.id, row: x, after: to[i - 1]?.id ?? null}];
    const keys = (Object.keys(x) as (keyof T)[]).filter((k) => !skip.includes(k) && JSON.stringify(x[k]) !== JSON.stringify(old[k]));
    return keys.length ? [{id: x.id, row: Object.fromEntries(keys.map((k) => [k, x[k]])) as Partial<T>}] : [];
  })];
}
function applyPatch<T extends {id: string}>(rows: T[], patch: Patch<T>): T[] {
  let out = rows;
  for (const {id, row, after} of patch) {
    const at = out.findIndex((x) => x.id === id);
    if (row === null) out = out.filter((x) => x.id !== id);
    else if (at >= 0) out = out.with(at, {...out[at]!, ...row});
    else if (after !== undefined) out = out.toSpliced(after === null ? 0 : (out.findIndex((x) => x.id === after) + 1 || out.length), 0, row as T);
  }
  return out;
}
/** 순서까지 바꾼 때만 순서도 맞춘다. 모르는 줄은 제자리에 둔다 */
const inOrder = <T extends {id: string}>(rows: T[], order: string[]) => { const known = order.flatMap((id) => rows.find((x) => x.id === id) ?? []); let n = 0; return rows.map((x) => (order.includes(x.id) ? known[n++]! : x)); };
const orderOf = <T extends {id: string}>(from: T[], to: T[]) => { const both = (a: T[], b: T[]) => a.filter((x) => b.some((y) => y.id === x.id)).map((x) => x.id); return both(from, to).join() === both(to, from).join() ? null : to.map((x) => x.id); };
/** 사실 확인은 되돌리지 않는다. 글이나 근거가 달라지면 저절로 풀린다 */
const linesChange = (from: SentLine[], to: SentLine[]): Change => ({lines: patchOf(from, to, ['checked'])});
const sectionsChange = (from: SentSection[], to: SentSection[]): Change => ({sections: patchOf(from, to), order: orderOf(from, to)});
type Step = {page: Page; back: Change; next: Change};
const KEEP = 60;
/** 다시 눌러도 되지 않는 까닭. 그 사이 파일을 지웠거나 장면이 없어졌다 */
const GONE = ['changed', 'not_found', 'bad_input', 'bad_file'];
/** 대본에 매여 있는 소리. 새로 쓰면 비워진다 */
const heardOf = ({edit}: ProjectData) => ({effects: edit.effects.length, picked: edit.music.filter((m) => m.sections?.length).length});
const lostText = (was: ReturnType<typeof heardOf>, now: ReturnType<typeof heardOf>) => { const all = [was.effects > 0 && !now.effects && `효과음 ${was.effects}개를 뺐습니다`, was.picked > 0 && !now.picked && '음악이 나올 구간을 비웠습니다'].filter(Boolean); return all.length ? `새로 쓴 내용에 맞지 않아 ${all.join('. ')}` : ''; };

export function useTools(id: string, data: ProjectData, page: Page, go: (page: Page) => void) {
  const param = {p: id}, cache = () => client.getQueryData<ProjectData>(['project', id]) ?? data;
  const refresh = () => client.invalidateQueries({queryKey: ['project', id]});
  const [, redraw] = useState(0), steps = useRef<{past: Step[]; future: Step[]}>({past: [], future: []}), here = useRef(page), queue = useRef<Promise<unknown>>(Promise.resolve());
  const [busy, setBusy] = useState<string | null>(null), [scene, setScene] = useState<string | null>(null), [trouble, setTrouble] = useState<{name: string; json: Help; message: string; next: string} | null>(null);
  here.current = page;
  /** 마지막으로 본 대본과 거기에 매인 소리 */
  const seen = useRef({before: data.before, heard: heardOf(data)});

  const remember = (back: Change, next: Change) => {
    steps.current = {past: [...steps.current.past.slice(1 - KEEP), {page: here.current, back, next}], future: []};
    redraw((n) => n + 1);
  };
  /** 새로 쓴 것 위에서는 앞의 고침을 되돌릴 수 없다. 대본이 그대로면 맞바꾸기는 남긴다 */
  const forget = (swaps: boolean) => { steps.current = {past: swaps ? steps.current.past.filter((s) => 'swap' in s.back) : [], future: []}; redraw((n) => n + 1); };
  const save = useAutosave(id, (back, next, brief) => remember({project: back, brief: brief?.back}, {project: next, brief: brief?.next}));

  /** 바꾼 내용을 서버에 보낸다. 되돌리기도 같은 길로 간다 */
  async function send(change: Change, onFail?: (e: ApiError) => void) {
    const {view: {prints}, script, asks} = cache();
    if ('project' in change) {
      const saved = await act(server.projects[':p'].$patch({param, json: {...change.project, brief: change.brief}}), onFail);
      if (saved) {
        await setProject(id, (old) => ({...old, project: saved.project}));
        // 넣는 사이 멈춘 새로 받기가 있었을 수 있다. 음성의 상태처럼 서버가 함께 바꾼 것을 다시 받는다
        void refresh();
      }
      return Boolean(saved);
    }
    const saved = await act(
      'swap' in change ? server.projects[':p'].script.swap.$post({param})
      : 'lines' in change ? server.projects[':p'].lines.$put({param, json: {from: prints.lines, lines: applyPatch(script.lines.map(sentLine), change.lines)}})
      : 'scenes' in change ? server.projects[':p'].scenes.$patch({param, json: change.scenes})
      : 'edit' in change ? server.projects[':p'].edit.$patch({param, json: change.edit as EditJson})
      : 'brief' in change ? server.projects[':p'].brief.$patch({param, json: change.brief})
      : 'idea' in change ? server.projects[':p'].ideas.$patch({param, json: change.idea})
      : 'asks' in change ? server.projects[':p'].asks.$put({param, json: {from: prints.asks, asks: applyPatch(asks.asks.map(askRow), change.asks).map(sentAsk)}})
      : server.projects[':p'].sections.$put({param, json: {from: prints.sections, sections: ((rows) => (change.order ? inOrder(rows, change.order) : rows))(applyPatch(script.sections.map(sentSection), change.sections))}}),
      onFail,
    );
    if (saved && 'swap' in change) seen.current = {before: saved.before, heard: heardOf(saved)};
    if (saved) await setProject(id, () => saved);
    else await refresh();
    return Boolean(saved);
  }
  /** 앞의 저장이 끝난 뒤에 한다. 목록을 통째로 보내므로 겹치면 안 된다 */
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
    void release();
    const mine = queue.current.then(work, work);
    queue.current = mine.catch(() => {});
    return mine;
  };
  /** 방향키나 글처럼 잇달아 바뀌어 잠깐 기다렸다 저장하는 것. 다른 저장이나 되돌리기, 화면을 떠나는 일이 먼저 오면 그때 바로 저장한다 */
  type Held = {key: string; change: {edit: EditChange} | {scenes: SceneChange[]}; done?: () => void; timer: number};
  const held = useRef<Held | null>(null), heldKey = useRef(Symbol()).current;
  const take = () => { const h = held.current; held.current = null; if (h) clearTimeout(h.timer); return h; };
  /** 저장하지 못한 것. 값을 지키고, 다음에 저장할 때나 작업실과 다시 이어졌을 때 함께 보낸다 */
  const unsaved = useRef<Held[]>([]), joined = useJoined();
  const release = async () => {
    const h = take(), todo = [...unsaved.current.filter((x) => x.key !== h?.key), ...(h ? [h] : [])];
    unsaved.current = [];
    if (!todo.length) return;
    const saved = await Promise.all(todo.map((x) => ('edit' in x.change ? editLook(x.change.edit) : editScenes(x.change.scenes))));
    unsaved.current = [...todo.filter((x, i) => !saved[i] && held.current?.key !== x.key), ...unsaved.current];
    if (!held.current) report(heldKey, unsaved.current.length ? 'failed' : 'saved');
    todo.forEach((x, i) => { if (saved[i]) x.done?.(); });
  };
  useEffect(() => { void release(); }, [joined]);
  const hold = (key: string, change: Held['change'], done?: () => void, wait = 500) => { if (held.current?.key === key) take(); else void release(); report(heldKey, 'saving'); held.current = {key, change, done, timer: window.setTimeout(release, wait)}; };
  /** 지금까지 바꾼 것을 모두 저장한다 */
  const settle = async () => { void release(); await save.flush(); await queue.current; };

  const editLines = (change: (lines: SentLine[]) => SentLine[]) => inTurn(async () => {
    const before = cache().script.lines.map(sentLine), after = change(before);
    if (JSON.stringify(after) === JSON.stringify(before)) return true;
    const next = linesChange(before, after), ok = await send(next);
    if (ok) remember(linesChange(after, before), next);
    return ok;
  });
  const editSections = (change: (sections: SentSection[]) => SentSection[]) => inTurn(async () => {
    const before = cache().script.sections.map(sentSection), after = change(before);
    if (JSON.stringify(after) === JSON.stringify(before)) return true;
    const next = sectionsChange(before, after), ok = await send(next);
    if (ok) remember(sectionsChange(after, before), next);
    return ok;
  });

  /** 장면 하나나 여럿을 고친다 */
  const editScenes = (rows: SceneChange[]) => inTurn(async () => {
    const old = cache().scenes.scenes, pairs = rows.flatMap((row) => { const from = old.find((s) => s.id === row.id), next = from && sceneChange(from, row as Partial<Scene>); return next && Object.keys(next).length > 1 ? [{from, next}] : []; });
    if (!pairs.length) return true;
    const next = {scenes: pairs.map((p) => p.next)}, back = {scenes: pairs.map(({from, next}) => sceneChange({...from!, ...next} as Scene, Object.fromEntries(Object.keys(next).map((k) => [k, from![k as keyof Scene]]))))}, ok = await send(next);
    if (ok) remember(back, next);
    return ok;
  });
  /** 정말 바뀌는 칸(next)과 그 칸의 지금 값(back). 되돌려도 그 사이 다른 곳에서 바꾼 칸은 그대로다. 바뀔 것이 없으면 null이다 */
  function editStep({look, scenes: rows = [], gaps = [], music = [], effects = [], ...rest}: EditChange): {next: EditChange; back: EditChange} | null {
    const {edit, project, scenes, script} = cache(), next: EditChange = {}, back: EditChange = {}, same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const now = {template: edit.template, base: edit.base, pace_seconds: project.pace_seconds};
    for (const k of Object.keys(rest) as (keyof typeof now)[]) if (rest[k] !== undefined && !same(rest[k], now[k])) { Object.assign(next, {[k]: rest[k]}); Object.assign(back, {[k]: now[k]}); }
    if (look) { const to = mergeLook(edit.look, look); if (!same(to, edit.look)) { next.look = lookDiff(edit.look, to); back.look = lookDiff(to, edit.look); } }
    const moved = rows.flatMap((row) => {
      const s = scenes.scenes.find((x) => x.id === row.id), to: SceneRow = {id: row.id}, from: SceneRow = {id: row.id};
      if (!s) return [];
      for (const k of ['motion', 'transition', 'shift'] as const) if (row[k] !== undefined && !same(row[k], s[k])) { Object.assign(to, {[k]: row[k]}); Object.assign(from, {[k]: s[k]}); }
      if (row.look !== undefined) { const made = row.look && withLook(s.look, row.look); if (!same(made, s.look)) { to.look = sceneDiff(s.look, made); from.look = sceneDiff(made, s.look); } }
      return Object.keys(to).length > 1 ? [{to, from}] : [];
    }), spaced = gaps.flatMap((g) => { const old = script.lines.find((l) => l.id === g.id); return old && old.gap !== g.gap ? [{to: g, from: {id: g.id, gap: old.gap, was: old.gap_was}}] : []; });
    if (moved.length) { next.scenes = moved.map((m) => m.to); back.scenes = moved.map((m) => m.from); }
    if (spaced.length) { next.gaps = spaced.map((m) => m.to); back.gaps = spaced.map((m) => m.from); }
    /** 한 줄을 얹기 전과 후에서 달라진 칸만. 새로 넣은 것은 빼면 되돌아가고, 뺀 것은 통째로 다시 넣는다. 그 사이 없어진 것은 그대로 보내 서버가 알리게 한다 */
    const stepOf = <T extends object>(was: T | undefined, now: T | undefined): {to: Partial<T> | null; from: Partial<T> | null} | null => {
      if (!was || !now) return was || now ? {to: now ?? null, from: was ?? null} : null;
      const keys = (Object.keys(now) as (keyof T)[]).filter((k) => !same(was[k], now[k])), of = (x: T) => Object.fromEntries(keys.map((k) => [k, x[k]])) as Partial<T>;
      return keys.length ? {to: of(now), from: of(was)} : null;
    };
    const songs = music.flatMap((m) => { const {next, missing} = mergeMusic(edit.music, [m]), bare = (x: Edit['music'][number] | undefined) => { if (!x) return; const {id: _, ...row} = x; return row; }, find = (all: Edit['music']) => bare(all.find((x) => x.id === m.id)), step = missing ? {to: m.row, from: m.row} : stepOf(find(edit.music), find(next)); return step ? [{to: {id: m.id, row: step.to}, from: {id: m.id, row: step.from}}] : []; });
    const hits = effects.flatMap((x) => { const {next, missing} = mergeEffects(edit.effects, [x]), find = (all: Edit['effects']) => { const y = all.find((e) => sameSpot(e, x)); return y && {sound: y.sound, below: y.below}; }, step = missing ? {to: x.row, from: x.row} : stepOf(find(edit.effects), find(next)), at = {scene: x.scene, at: x.at}; return step ? [{to: {...at, row: step.to}, from: {...at, row: step.from}}] : []; });
    if (songs.length) { next.music = songs.map((s) => s.to); back.music = songs.map((s) => s.from); }
    if (hits.length) { next.effects = hits.map((s) => s.to); back.effects = hits.map((s) => s.from); }
    return Object.keys(next).length ? {next, back} : null;
  }
  /** 바꿀 값이 지금 값에 달려 있으면(낱말 더하기처럼) 함수로 준다. 앞의 저장이 끝난 뒤의 값으로 부른다 */
  const editLook = (change: EditChange | ((now: ProjectData) => EditChange)) => inTurn(async () => {
    const step = editStep(typeof change === 'function' ? change(cache()) : change);
    if (!step) return true;
    const ok = await send({edit: step.next});
    if (ok) remember({edit: step.back}, {edit: step.next});
    return ok;
  });
  type BriefNow = NonNullable<ProjectData['project']['brief']>;
  /** 세부 항목을 고르거나 적거나 잠근다. 지금 값에서 계산하므로 함수로 받는다 */
  const editBrief = (change: (now: BriefNow) => BriefPatch) => inTurn(async () => {
    const {brief} = cache().project;
    if (!brief) return false;
    const step = briefStep(brief, change(brief)) as {back: BriefPatch; next: BriefPatch} | null;
    if (!step) return true;
    // 화면이 본 잠금(seen)이 함께 가서, 다른 창에서 그 사이 잠근 항목을 덮지 않는다
    const ok = await send({brief: step.next});
    if (ok) remember({brief: step.back}, {brief: step.next});
    return ok;
  });
  /** 앞의 주제에서 넘어온 잠근 항목을 그대로 쓴다. 값은 바뀌지 않아 되돌리기에 넣지 않는다 */
  const keepOld = (item: Item) => inTurn(() => send({brief: {[item]: {locked: true, seen: true}}}));
  const hideIdea = (topic: string) => inTurn(async () => {
    const ok = await send({idea: {topic, hidden: true}});
    if (ok) remember({idea: {topic, hidden: false}}, {idea: {topic, hidden: true}});
    return ok;
  });
  /** 템플릿의 값과 이미지는 서버가 베껴 온다 */
  const applyTemplate = (template: string) => inTurn(async () => {
    const {edit: was, project: {pace_seconds: pace}} = cache(), saved = await act(server.projects[':p'].edit.template.$post({param, json: {id: template}}));
    if (!saved) return false;
    await setProject(id, () => saved);
    const {edit: now, project} = saved;
    remember({edit: {template: was.template, base: was.base, look: lookDiff(now.look, was.look), pace_seconds: pace}}, {edit: {template: now.template, base: now.base, look: lookDiff(was.look, now.look), pace_seconds: project.pace_seconds}});
    return true;
  });
  /** 찾은 자료를 장면에 넣는다. 원본을 받아야 해서 몇 초 걸릴 수 있다. at이 있으면 그때부터 잠깐 보인다 */
  const pickMedia = (sceneId: string, media: string, at?: number) => inTurn(async () => {
    const find = () => cache().scenes.scenes.find((s) => s.id === sceneId)!, before = find();
    setBusy(`pick-${media}`);
    try {
      if (!(await act(server.projects[':p'].scenes[':s'].pick.$post({param: {p: id, s: sceneId}, json: {media, at}})))) return false;
      await client.fetchQuery({queryKey: ['project', id], queryFn: () => read(server.projects[':p'].$get({param})), staleTime: 0});
      const after = find();
      remember({scenes: [sceneChange(after, before)]}, {scenes: [sceneChange(before, after)]});
      return true;
    } finally { setBusy(null); }
  });

  /** 요청 하나를 적거나 고친다. 적은 말과 제외할 것이 모두 비면 없앤다 */
  const blank = ({scope, target}: Pick<SentAsk, 'scope' | 'target'>): AskRow => ({id: askId({scope, target}), scope, target, raw: '', exclude: '', must: false, use: 'refined', edited: null});
  const setAsk = (place: Pick<SentAsk, 'scope' | 'target'>, patch: Partial<SentAsk>) => inTurn(async () => {
    const before = cache().asks.asks.map(askRow), row = {...(before.find((a) => a.id === askId(place)) ?? blank(place)), ...patch};
    const empty = !row.raw.trim() && !row.exclude.trim(), at = before.findIndex((a) => a.id === row.id);
    const after = empty ? before.filter((a) => a.id !== row.id) : at < 0 ? [...before, row] : before.with(at, row);
    if (JSON.stringify(after) === JSON.stringify(before)) return true;
    const next = {asks: patchOf(before, after)}, ok = await send(next);
    if (ok) remember({asks: patchOf(after, before)}, next);
    return ok;
  });
  const leaveAsk = (place: Pick<SentAsk, 'scope' | 'target'>, patch: Partial<SentAsk>) => void act(server.projects[':p'].asks.one.$patch({param, json: sentAsk({...(cache().asks.asks.map(askRow).find((a) => a.id === askId(place)) ?? blank(place)), ...patch})}, {init: {keepalive: true}}));
  /** 찾을 곳과 참고 화면 */
  const setPlaces = async (json: Partial<Pick<ProjectData['asks'], 'sources' | 'reference_ok'>>) => { await act(server.projects[':p'].asks.$patch({param, json})); await refresh(); };
  /** 확인한 내용으로 자료를 찾는다. 이미 찾은 장면은 건너뛴다 */
  async function search() {
    await settle();
    // 이미 찾은 자료가 있으면 말없이 바꾸지 않고, 걸리는 장면의 전과 후를 먼저 보인다
    if (!cache().view.asked && cache().view.board.some((b) => b.searched)) { if (await run('compare')) go('compare'); return; }
    if (!(await act(server.projects[':p'].confirm.$post({param, json: {what: 'asks'}}))) || !(await run('find'))) return refresh();
    go('scenes');
  }

  /** 창을 닫을 때. 앞의 저장을 기다리지 않고 바로 보낸다. 창이 닫혀도 요청은 끝까지 간다 */
  const leaving = {init: {keepalive: true}};
  const leaveLine = (l: string, text: string) => void act(server.projects[':p'].lines[':l'].$patch({param: {p: id, l}, json: {text}}, leaving));
  const leaveBrief = (change: BriefPatch) => { const {brief} = cache().project, step = brief && briefStep(brief, change); if (step) void act(server.projects[':p'].brief.$patch({param, json: step.next as BriefPatch}, leaving)); };
  const leaveSection = (sectionId: string, patch: Partial<SentSection>) => {
    const {view, script} = cache();
    void act(server.projects[':p'].sections.$put({param, json: {from: view.prints.sections, sections: script.sections.map(sentSection).map((s) => (s.id === sectionId ? {...s, ...patch} : s))}}, leaving));
  };

  /** 장면의 글처럼 쓰던 것을 창이 닫힐 때 */
  const leaveScenes = (json: SceneChange[]) => void act(server.projects[':p'].scenes.$patch({param, json}, leaving));
  const leaveHeld = useRef(() => {});
  leaveHeld.current = () => { const last = take(), all = [...unsaved.current.filter((x) => x.key !== last?.key), ...(last ? [last] : [])]; unsaved.current = []; for (const {change} of all) if ('scenes' in change) leaveScenes(change.scenes); else void act(server.projects[':p'].edit.$patch({param, json: change.edit as EditJson}, leaving)); };
  useEffect(() => { const now = () => leaveHeld.current(); addEventListener('pagehide', now); return () => { removeEventListener('pagehide', now); now(); }; }, []);

  const travel = async (way: 'back' | 'next') => {
    await settle();
    await inTurn(async () => {
      let skipped = 0, reason = '';
      for (;;) {
        const {past, future} = steps.current, step = way === 'back' ? past.at(-1) : future[0], back = way === 'back';
        if (!step) break;
        const attempt = async () => { let why: ApiError | null = null; await send(step[way], (e) => { why = e; }); return why as ApiError | null; };
        // 다른 창에서 바뀐 것뿐이면 새로 받은 뒤에는 된다
        let why = await attempt();
        if (why?.code === 'changed') why = await attempt();
        if (why && !GONE.includes(why.code)) { sorry(why); break; }
        // 할 수 없는 단계를 남겨 두면 그 앞의 것까지 막힌다
        steps.current = back ? {past: past.slice(0, -1), future: why ? future : [step, ...future]} : {past: why ? past : [...past, step], future: future.slice(1)};
        if (why) { skipped++; reason = why.message; continue; }
        if (here.current !== step.page) go(step.page);
        break;
      }
      redraw((n) => n + 1);
      if (skipped) toast(`${reason}. ${way === 'back' ? '되돌릴' : '다시 할'} 수 없는 단계 ${skipped}개는 건너뛰었습니다`);
    });
  };
  /** 음원 파일을 지우면 그 음원을 다시 넣는 되돌리기도 할 수 없다 */
  const dropSound = async (sound: string) => {
    await settle();
    if (!(await act(server.projects[':p'].sounds[':s'].$delete({param: {p: id, s: sound}})))) return false;
    steps.current = {past: withoutSound(steps.current.past, sound), future: withoutSound(steps.current.future, sound)};
    await refresh();
    redraw((n) => n + 1);
    return true;
  };

  /** 짧은 AI 도움. 도는 동안 busy가 그 이름이다. 받지 못하면 까닭과 시킨 일을 trouble에 남겨, 화면이 다시 요청하게 한다 */
  async function help(name: string, json: Help) {
    await settle();
    setBusy(name);
    setTrouble(null);
    const before = cache().script.sections.map(sentSection), {brief} = cache().project;
    try {
      const made = await read(server.projects[':p'].help.$post({param, json})).catch((e: unknown) => { /* 이 셋은 화면이 까닭과 다시 요청을 보여 준다 */ if (!['ideas', 'count', 'brief'].includes(json.task)) sorry(e); setTrouble({name, json, message: (e as ApiError).message, next: (e as ApiError).next}); });
      if (!made) { await refresh(); return; }
      const now = await client.fetchQuery({queryKey: ['project', id], queryFn: () => read(server.projects[':p'].$get({param})), staleTime: 0});
      if (json.task === 'section') { const after = now.script.sections.map(sentSection); remember(sectionsChange(after, before), sectionsChange(before, after)); }
      if (json.task === 'brief' && brief && made.brief?.changed.length) { const after = now.project.brief!, step = briefStep(brief, Object.fromEntries(made.brief.changed.map((k) => [k, after[k]]))) as {back: BriefPatch; next: BriefPatch} | null; if (step) remember({brief: step.back}, {brief: step.next}); }
      return made;
    } finally { setBusy(null); }
  }

  /* 오래 걸리는 일 */
  const started = useRef<{onward: boolean; before: string | null; heard: ReturnType<typeof heardOf>} | null>(null), {job} = data, running = job?.state === 'running' ? job.kind : null, was = useRef(running);
  async function run(kind: JobKind, options: JobOptions = {}) {
    await settle();
    started.current = {onward: options.onward ?? false, before: cache().before, heard: heardOf(cache())};
    const ok = await act(server.projects[':p'].job.$post({param, json: {kind, ...options}}));
    await refresh();
    return Boolean(ok);
  }
  useEffect(() => {
    const kind = was.current;
    was.current = running;
    if (!kind || running) return;
    const first = started.current;
    started.current = null;
    // 대본이나 구성이 통째로 바뀐 때만 앞의 것으로 맞바꿀 수 있게 기억한다
    const swapped = first !== null && first.before !== data.before;
    if (['research', 'outline', 'script'].includes(kind)) forget(!swapped);
    if (swapped) remember({swap: true}, {swap: true});
    const now = heardOf(data), lost = ['outline', 'script'].includes(kind) ? lostText(first?.heard ?? seen.current.heard, now) : '';
    seen.current = {before: data.before, heard: now};
    if (job?.state === 'canceled') toast([data.usage.usd || data.usage.unknown ? `중지했습니다. 이 영상의 사용 금액은 ${moneyText(data.usage)}입니다` : '중지했습니다. 추가 비용은 없습니다', lost].filter(Boolean).join('. '));
    else if (lost) toast(swapped ? `${lost}. 되돌리기를 누르면 이전 대본과 함께 돌아옵니다` : lost, swapped ? () => void travel('back') : undefined);
    if (job?.state !== 'done') return;
    if (kind === 'outline' && first?.onward && data.script.lines.length && here.current === 'outline') go('script');
    if (kind === 'render') toast('영상이 완성됐습니다');
    if (kind === 'facts') toast('근거를 모두 찾았습니다. 결과를 보고 확인해 주세요');
    if (kind === 'dub') toast('더빙이 끝나 대사 시각이 확정됐습니다');
  }, [running]);

  // 대본을 붙여넣었거나 다른 창에서 통째로 바꿨다. 앞의 고침을 되돌리면 관계없는 새 문장과 장면에 들어간다
  useEffect(() => {
    if (running) return;
    const was = seen.current, now = heardOf(data);
    seen.current = {before: data.before, heard: now};
    if (was.before === data.before) return;
    forget(false);
    const lost = lostText(was.heard, now);
    // 붙여넣은 화면이 띄우는 안내를 덮지 않게 그다음에 알린다
    if (lost) setTimeout(() => toast(lost), 4300);
  }, [data.before, data.edit, running]);

  /* 문장과 구성의 저장 상태. 칸마다 useDraft가 알린다 */
  const drafts = useRef(new Map<symbol, SaveState>()), [draftState, setDraftState] = useState<SaveState>('saved');
  const report = useRef((key: symbol, state: SaveState) => {
    if (state === 'saved') drafts.current.delete(key); else drafts.current.set(key, state);
    const all = [...drafts.current.values()];
    setDraftState(all.includes('failed') ? 'failed' : all.length ? 'saving' : 'saved');
  }).current;
  const states = [save.state, draftState];

  /** 제목을 비운 채 떠나면 앞의 제목으로 돌아온다 */
  const keepTitle = () => { if (save.draft.title !== undefined && !save.draft.title.trim()) save.change({title: cache().project.title}, 0); };

  const tools = {
    id, data, /** 화면이 다시 그려지기 전이라도 가장 새 자료 */ now: cache, page, go, busy, running, report, keepTitle,
    /** 저장하기 전의 값까지 더한 설정 */
    project: {...data.project, ...save.draft}, change: save.change, saving: (states.includes('failed') ? 'failed' : states.includes('saving') ? 'saving' : 'saved') as SaveState, settle, refresh,
    /** 서버의 짧은 일을 기다리는 동안 버튼을 잠근다 */ setWaiting: setBusy,
    editLines, editSections, editScenes, editLook, dropSound, hold, release, /** 이 이름으로 저장을 기다리는 것이 있다 */ holding: (key?: string) => [held.current, ...unsaved.current].some((x) => x && (key === undefined || x.key === key)), applyTemplate, /** 마지막에 고친 것 */ latest: () => steps.current.past.at(-1) ?? null, pickMedia, scene, setScene, leaveLine, leaveSection, leaveScenes, editBrief, keepOld, leaveBrief, hideIdea, /** 마지막 AI 도움을 받지 못한 까닭 */ trouble, setAsk, leaveAsk, setPlaces, search, help, run,
    stop: () => act(server.projects[':p'].job.$delete({param})).then(refresh),
    undo: () => travel('back'), redo: () => travel('next'), canUndo: steps.current.past.length > 0, canRedo: steps.current.future.length > 0,
  };
  if (!isTour(id)) return tools;
  // 예시 영상. 고치는 일은 모두 보내기 전에 막고 어떻게 하면 고칠 수 있는지 알린다. 화면을 떠날 때 보내는 것은 조용히 버린다
  const no = async () => { viewOnly(); return false; }, drop = () => {};
  return {...tools, project: data.project, saving: 'saved' as const, change: viewOnly, hold: viewOnly, report: drop, leaveLine: drop, leaveSection: drop, leaveScenes: drop, leaveAsk: drop, leaveBrief: drop,
    editLines: no, editSections: no, editScenes: no, editLook: no, editBrief: no, keepOld: no, hideIdea: no, dropSound: no, applyTemplate: no, pickMedia: no, setAsk: no, run: no,
    setPlaces: async () => viewOnly(), search: async () => viewOnly(), help: async () => { viewOnly(); return undefined; }, stop: async () => viewOnly(), keepTitle: drop};
}
export type Tools = ReturnType<typeof useTools>;

export const Current = createContext<Tools | null>(null);
export const useCurrent = () => useContext(Current)!;

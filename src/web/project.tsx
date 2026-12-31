import {createContext, useContext, useEffect, useRef, useState} from 'react';
import type {JobKind, JobOptions, ProjectPatch, ScenePatch} from '../schema.ts';
import {act, client, read, server, setProject, type ProjectData} from './api.ts';
import {useAutosave, type SaveState} from './autosave.ts';
import {toast} from './ui.tsx';

/** 영상 한 편의 화면들이 함께 쓰는 것: 자료, 저장, 되돌리기, AI에게 시키기 */

export type Page = 'topic' | 'refine' | 'directions' | 'outline' | 'style' | 'script' | 'ask' | 'check' | 'scenes' | 'edit' | 'play' | 'done';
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
type Help = Parameters<(typeof server.projects)[':p']['help']['$post']>[0]['json'];

const sentLine = ({by: _, kind: __, ...l}: Line): SentLine => l, sentSection = ({by: _, ...s}: Section): SentSection => s;
const askRow = ({id, scope, target, raw, exclude, must, use, edited}: AskRow): AskRow => ({id, scope, target, raw, exclude, must, use, edited}), sentAsk = ({id: _, ...a}: AskRow): SentAsk => a;

/** 목록에서 바뀐 것만. row가 null이면 지운다. after는 새로 넣을 자리(그 줄의 뒤, null이면 맨 앞)다 */
type Patch<T> = {id: string; row: Partial<T> | null; after?: string | null}[];
/** 되돌릴 수 있는 것 하나. swap은 새로 쓰기 전의 대본과 맞바꾸기다 */
type Change = {project: ProjectPatch} | {lines: Patch<SentLine>} | {sections: Patch<SentSection>; order: string[] | null} | {asks: Patch<AskRow>} | {scenes: SceneChange[]} | {swap: true};

const SCENE = ['text', 'pick', 'pick_by', 'pick_from', 'sure', 'reason', 'kept', 'reviewed', 'motion', 'transition', 'shift', 'start', 'focus', 'insert', 'caption'] as const;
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

export function useTools(id: string, data: ProjectData, page: Page, go: (page: Page) => void) {
  const param = {p: id}, cache = () => client.getQueryData<ProjectData>(['project', id]) ?? data;
  const refresh = () => client.invalidateQueries({queryKey: ['project', id]});
  const [, redraw] = useState(0), steps = useRef<{past: Step[]; future: Step[]}>({past: [], future: []}), here = useRef(page), queue = useRef<Promise<unknown>>(Promise.resolve());
  const [busy, setBusy] = useState<string | null>(null), [scene, setScene] = useState<string | null>(null);
  here.current = page;

  const remember = (back: Change, next: Change) => {
    steps.current = {past: [...steps.current.past.slice(1 - KEEP), {page: here.current, back, next}], future: []};
    redraw((n) => n + 1);
  };
  /** 새로 쓴 것 위에서는 앞의 고침을 되돌릴 수 없다. 대본이 그대로면 맞바꾸기는 남긴다 */
  const forget = (swaps: boolean) => { steps.current = {past: swaps ? steps.current.past.filter((s) => 'swap' in s.back) : [], future: []}; redraw((n) => n + 1); };
  const save = useAutosave(id, (back, next) => remember({project: back}, {project: next}));

  /** 바꾼 내용을 서버에 보낸다. 되돌리기도 같은 길로 간다 */
  async function send(change: Change) {
    const {view: {prints}, script, asks} = cache();
    if ('project' in change) {
      const saved = await act(server.projects[':p'].$patch({param, json: change.project}));
      if (saved) await setProject(id, (old) => ({...old, project: saved.project}));
      return Boolean(saved);
    }
    const saved = await act(
      'swap' in change ? server.projects[':p'].script.swap.$post({param})
      : 'lines' in change ? server.projects[':p'].lines.$put({param, json: {from: prints.lines, lines: applyPatch(script.lines.map(sentLine), change.lines)}})
      : 'scenes' in change ? server.projects[':p'].scenes.$patch({param, json: change.scenes})
      : 'asks' in change ? server.projects[':p'].asks.$put({param, json: {from: prints.asks, asks: applyPatch(asks.asks.map(askRow), change.asks).map(sentAsk)}})
      : server.projects[':p'].sections.$put({param, json: {from: prints.sections, sections: ((rows) => (change.order ? inOrder(rows, change.order) : rows))(applyPatch(script.sections.map(sentSection), change.sections))}}),
    );
    if (saved) await setProject(id, () => saved);
    else await refresh();
    return Boolean(saved);
  }
  /** 앞의 저장이 끝난 뒤에 한다. 목록을 통째로 보내므로 겹치면 안 된다 */
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
    const mine = queue.current.then(work, work);
    queue.current = mine.catch(() => {});
    return mine;
  };
  const settle = async () => { await save.flush(); await queue.current; };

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
    if (!(await act(server.projects[':p'].confirm.$post({param, json: {what: 'asks'}}))) || !(await run('find'))) return refresh();
    go('scenes');
  }

  /** 창을 닫을 때. 앞의 저장을 기다리지 않고 바로 보낸다. 창이 닫혀도 요청은 끝까지 간다 */
  const leaving = {init: {keepalive: true}};
  const leaveLine = (l: string, text: string) => void act(server.projects[':p'].lines[':l'].$patch({param: {p: id, l}, json: {text}}, leaving));
  const leaveSection = (sectionId: string, patch: Partial<SentSection>) => {
    const {view, script} = cache();
    void act(server.projects[':p'].sections.$put({param, json: {from: view.prints.sections, sections: script.sections.map(sentSection).map((s) => (s.id === sectionId ? {...s, ...patch} : s))}}, leaving));
  };

  const travel = async (way: 'back' | 'next') => {
    await settle();
    await inTurn(async () => {
      const {past, future} = steps.current, step = way === 'back' ? past.at(-1) : future[0];
      if (!step || !(await send(step[way]))) return;
      steps.current = way === 'back' ? {past: past.slice(0, -1), future: [step, ...future]} : {past: [...past, step], future: future.slice(1)};
      redraw((n) => n + 1);
      if (here.current !== step.page) go(step.page);
    });
  };

  /** 짧은 AI 도움. 도는 동안 busy가 그 이름이다 */
  async function help(name: string, json: Help) {
    await settle();
    setBusy(name);
    const before = cache().script.sections.map(sentSection);
    try {
      const made = await act(server.projects[':p'].help.$post({param, json}));
      if (!made) { await refresh(); return; }
      const now = await client.fetchQuery({queryKey: ['project', id], queryFn: () => read(server.projects[':p'].$get({param})), staleTime: 0});
      if (json.task === 'section') { const after = now.script.sections.map(sentSection); remember(sectionsChange(after, before), sectionsChange(before, after)); }
      return made;
    } finally { setBusy(null); }
  }

  /* 오래 걸리는 일 */
  const started = useRef<{onward: boolean; before: string | null} | null>(null), {job} = data, running = job?.state === 'running' ? job.kind : null, was = useRef(running);
  async function run(kind: JobKind, options: JobOptions = {}) {
    await settle();
    started.current = {onward: options.onward ?? false, before: cache().before};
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
    if (job?.state === 'canceled') toast('중지했습니다. 추가 비용은 없습니다');
    if (job?.state !== 'done') return;
    if (kind === 'outline' && first?.onward && data.script.lines.length && here.current === 'outline') go('script');
    if (kind === 'render') toast('영상이 완성됐습니다');
    if (kind === 'dub') toast('더빙이 끝나 대사 시각이 확정됐습니다');
  }, [running]);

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

  return {
    id, data, page, go, busy, running, report, keepTitle,
    /** 저장하기 전의 값까지 더한 설정 */
    project: {...data.project, ...save.draft}, change: save.change, saving: (states.includes('failed') ? 'failed' : states.includes('saving') ? 'saving' : 'saved') as SaveState, settle, refresh,
    /** 서버의 짧은 일을 기다리는 동안 버튼을 잠근다 */ setWaiting: setBusy,
    editLines, editSections, editScenes, pickMedia, scene, setScene, leaveLine, leaveSection, setAsk, leaveAsk, setPlaces, search, help, run,
    stop: () => act(server.projects[':p'].job.$delete({param})).then(refresh),
    undo: () => travel('back'), redo: () => travel('next'), canUndo: steps.current.past.length > 0, canRedo: steps.current.future.length > 0,
  };
}
export type Tools = ReturnType<typeof useTools>;

export const Current = createContext<Tools | null>(null);
export const useCurrent = () => useContext(Current)!;

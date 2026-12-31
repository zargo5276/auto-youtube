import type {ProjectData} from './api.ts';
import {Strip, type Clip} from './frame.tsx';
import {part, plannedText} from './parts.tsx';
import {useCurrent, type SceneChange, type Tools} from './project.tsx';
import {act, server} from './api.ts';
import {Button, Icon, toast} from './ui.tsx';

/** 자료 단계의 화면들이 함께 쓰는 장면의 차례 */

export type Row = ProjectData['view']['board'][number];
export type Scene = ProjectData['scenes']['scenes'][number];

/** 장면을 구간마다 묶는다. at은 0부터 세는 장면의 차례다 */
export function groupsOf({script, view}: ProjectData) {
  const groups: {id: string; key: string; name: string; start: number; seconds: number; rows: {row: Row; at: number}[]}[] = [];
  view.board.forEach((row, at) => {
    const id = script.lines.find((l) => l.id === row.line_id)!.section_id;
    if (groups.at(-1)?.id !== id) groups.push({id, key: `${id}-${at}`, name: script.sections.find((s) => s.id === id)?.name ?? '이전 구성의 구간', start: row.start, seconds: 0, rows: []});
    const group = groups.at(-1)!;
    group.rows.push({row, at});
    group.seconds = (view.board[at + 1]?.start ?? view.total) - group.start;
  });
  return groups;
}
/** 장면에 보일 자료: 고른 것, 없으면 조사하면서 찾은 것 */
export function mediaOf({scenes, media}: ProjectData, row: Row) {
  const scene = scenes.scenes.find((s) => s.id === row.id);
  return {scene, picked: media.media.find((m) => m.id === scene?.pick), near: media.media.find((m) => m.id === row.near)};
}

export function SceneStrip({onPick, at}: {onPick?: (id: string) => void; at?: string}) {
  const {id, data, running, page, go} = useCurrent(), {view} = data;
  const clips = view.board.map((row): Clip => {
    const {scene, picked, near} = mediaOf(data, row), shown = picked ?? (row.searched || page === 'scenes' ? undefined : near), base = {id: row.id, start: row.start, seconds: row.seconds, label: row.text};
    if (shown?.thumb) return {...base, image: `/api/media/${id}/thumb/${shown.id}`, flag: Boolean(picked && row.why)};
    if (row.searched) return {...base, state: 'empty'};
    return running === 'find' ? {...base, state: 'waiting'} : {...base, text: plannedText(scene?.draw?.kind, scene?.media === 'clip')};
  });
  return <Strip unit="장면" sections={groupsOf(data).map(({key, name, start, seconds}) => ({id: key, name, start, seconds}))} clips={clips} total={view.total} guess={view.guess} at={at} onPick={onPick} onPlay={canPlay(data) && page === 'scenes' && running !== 'find' ? () => go('play') : undefined} />;
}

/** 전체 미리보기를 열 수 있는가 */
export const canPlay = ({view}: ProjectData) => view.confirmed && view.board.some((b) => b.searched) && view.lines.every((l) => l.voice !== 'none');

/* ───────── 이어 쓰기 ───────── */

/** 옆 장면의 자료를 그대로 이어 쓴다. 사이의 전환을 없애 한 화면으로 보이게 한다 */
export function extend(data: ProjectData, at: number, by: -1 | 1): SceneChange[] | null {
  const {board} = data.view, row = board[at], near = board[at + by], from = near && mediaOf(data, near);
  if (!row?.picked || !from?.scene || !from.picked) return null;
  const {pick, motion, focus, start} = from.scene, cut = {kind: 'cut', seconds: 0.5} as const;
  const mine: SceneChange = {id: row.id, pick, pick_by: 'user', pick_from: row.picked, sure: true, reason: `${by < 0 ? '앞' : '뒤'} 장면의 자료를 이어 씁니다`, reviewed: null, motion, focus, start, insert: null};
  return by < 0 ? [{...mine, transition: cut}] : [mine, {id: near!.id, transition: cut}];
}
export function Extend({at}: {at: number}) {
  const t = useCurrent();
  return <div className={part.row} style={{flexWrap: 'wrap'}}>{([-1, 1] as const).map((by) => { const change = extend(t.data, at, by); return change && <Button key={by} size="small" icon="link" disabled={t.running !== null} onClick={() => t.editScenes(change)}>{by < 0 ? '앞' : '뒤'} 장면 자료 이어 쓰기</Button>; })}</div>;
}

/* ───────── 다음에 할 일 ───────── */

export const toCheck = ({view}: ProjectData) => view.board.filter((b) => b.why !== null);
/** 근거가 없거나 사실 확인을 다시 받아야 하는 문장. 대사를 고친 뒤에 생긴다 */
export const unsureLines = ({view}: ProjectData) => view.lines.filter((l) => l.need !== null);
export const staleLines = ({view}: ProjectData) => view.lines.filter((l) => l.voice === 'stale');
/** 대사를 고친 문장만 음성을 다시 만든다. AI를 부르지 않고 이 PC에서 읽는다 */
export async function readAgain(t: Tools, lines: string[]) {
  await t.settle();
  t.setWaiting('voice');
  try {
    for (const l of lines) if (!(await act(server.projects[':p'].lines[':l'].take.$post({param: {p: t.id, l}})))) return;
    toast('음성을 다시 만들었습니다');
  } finally { t.setWaiting(null); await t.refresh(); }
}
/** 장면을 연다 */
export const openScene = (t: Tools, id: string) => { t.setScene(id); t.go('edit'); };
export async function makeFilm(t: Tools) { if (await t.run('render')) t.go('done'); }

/** 위쪽의 버튼. 남은 일 가운데 가장 먼저 할 것 하나다 */
export function NextAction() {
  const t = useCurrent(), {data} = t, left = toCheck(data), stale = staleLines(data), unsure = unsureLines(data), off = t.running !== null || t.busy !== null;
  if (unsure.length) return <Button look="warn" icon="flag" disabled={off} onClick={() => openScene(t, data.view.board.find((b) => b.line_id === unsure[0]!.id)!.id)}>확인할 문장 {unsure.length}개 보기</Button>;
  if (stale.length) return <Button look="warn" icon="mic" disabled={off} onClick={() => readAgain(t, stale.map((l) => l.id))}>음성 {stale.length}개 다시 만들기</Button>;
  if (left.length) return <Button look="warn" icon="flag" disabled={off} onClick={() => openScene(t, left[0]!.id)}>확인할 장면 {left.length}개 보기</Button>;
  if (!data.view.watched) return <Button look="primary" icon="play" disabled={off} onClick={() => t.go('play')}>전체 미리보기</Button>;
  if (data.state.status === 'done') return <Button look="primary" icon="check" onClick={() => t.go('done')}>완성 화면으로</Button>;
  return <Button look="primary" icon="film" disabled={off} onClick={() => makeFilm(t)}>{data.film ? '다시 만들기' : '영상 만들기'}</Button>;
}
export function Order() {
  const {data} = useCurrent(), steps: [string, boolean][] = [['장면 확인', !toCheck(data).length && !staleLines(data).length && !unsureLines(data).length], ['전체 미리보기', data.view.watched], ['영상 만들기', data.state.status === 'done']], now = steps.findIndex(([, done]) => !done);
  return <ol className={part.todo}>{steps.map(([name, done], i) => <li key={name} className={done ? part.did : i === now ? part.now : undefined}><em>{done ? <Icon name="check" /> : i + 1}</em><span>{name}</span></li>)}</ol>;
}

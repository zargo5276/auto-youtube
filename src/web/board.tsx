import type {ProjectData} from './api.ts';
import css from './frame.module.css';
import {part} from './parts.tsx';
import {useCurrent, type SceneChange, type Tools} from './project.tsx';
import {act, server} from './api.ts';
import {canDraw, takeOver} from './draw.ts';
import {DRAWS} from './site.ts';
import {Button, toast, ui} from './ui.tsx';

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
  // 대사를 바꿔 다시 나눠야 하는 문장에는 앞의 그림을 보이지 않는다
  const scene = row.old ? undefined : scenes.scenes.find((s) => s.id === row.id);
  return {scene, picked: media.media.find((m) => m.id === scene?.pick), near: media.media.find((m) => m.id === row.near)};
}

/** 타임라인에 보일 것이 있다: 고른 자료나 더빙한 음성 */
export const filled = (data: ProjectData) => data.view.lines.some((l) => l.voice !== 'none') || data.view.board.some((row) => mediaOf(data, row).picked);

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
export const openScene = (t: Tools, id: string) => { t.setScene(id); t.go('material'); };
export async function makeFilm(t: Tools) {
  const {asks} = t.data.state;
  if (DRAWS && !(await canDraw())) return;
  if (!(await t.run('render'))) return;
  // 시작한 뒤에 맡는다. 거절된 창이 나중에 다른 창의 그리기를 가져가지 않게 한다
  if (DRAWS) takeOver();
  t.go('done');
  if (asks) toast(`검색하지 않은 요청 ${asks}개는 이번 영상에 들어가지 않습니다`);
}
export const unsearchedText = (n: number) => `검색하지 않은 요청 ${n}개 보기`;
/** 완성한 뒤에 적기만 한 요청. 할 일로 이끌지 않는 대신 여기서 알린다 */
export function Unsearched({className}: {className?: string}) {
  const t = useCurrent(), {asks} = t.data.state;
  return asks ? <div className={className}><button type="button" className={ui.link} onClick={() => t.go('ask')}>{unsearchedText(asks)}</button></div> : null;
}

/** 위쪽의 버튼. 남은 일 가운데 가장 먼저 할 것 하나다 */
export function NextAction() {
  const t = useCurrent(), {data} = t, left = toCheck(data), stale = staleLines(data), unsure = unsureLines(data), off = t.running !== null || t.busy !== null;
  if (unsure.length) return <Button look="warn" icon="flag" disabled={off} onClick={() => openScene(t, data.view.board.find((b) => b.line_id === unsure[0]!.id)!.id)}>확인할 문장 {unsure.length}개 보기</Button>;
  if (stale.length) return <Button look="warn" icon="mic" disabled={off} onClick={() => readAgain(t, stale.map((l) => l.id))}>음성 {stale.length}개 다시 만들기</Button>;
  if (left.length) return <Button look="warn" icon="flag" disabled={off} onClick={() => openScene(t, left[0]!.id)}>확인할 장면 {left.length}개 보기</Button>;
  if (t.page !== 'edit' && !data.view.watched) return <Button look="primary" icon="cr" disabled={off} onClick={() => t.go('edit')}>편집으로</Button>;
  if (!data.view.watched) return <Button look="primary" icon="play" disabled={off} onClick={() => t.go('play')}>전체 미리보기</Button>;
  if (data.state.status === 'done') return <Button look="primary" icon="check" onClick={() => t.go('done')}>완성 화면으로</Button>;
  return <Button look="primary" icon="film" disabled={off} onClick={() => makeFilm(t)}>{data.film ? '다시 만들기' : '영상 만들기'}</Button>;
}
/** 영상을 만들기 전에 마쳐야 하는 확인. 여러 화면에 나뉜 조건을 모은다. 서버가 만들기 전에 보는 것(film.ts의 assertCanFilm)과 같다 */
export function remainingOf(data: ProjectData): {name: string; to: 'script' | 'ask' | 'scene' | 'play'; scene?: string}[] {
  const {view, project, script} = data, unsure = unsureLines(data).length, voices = view.lines.filter((l) => l.voice !== 'ok').length, left = toCheck(data), empty = view.board.filter((b) => !b.searched && !mediaOf(data, b).picked).length;
  // 대본을 쓰는 동안에는 부담이 되지 않게 보이지 않는다
  if (!script.lines.length || project.confirmed.script === null || data.state.status === 'done') return [];
  return [
    ...(unsure ? [{name: `문장 ${unsure}개`, to: 'script' as const}] : !view.confirmed ? [{name: '대본 확정', to: 'script' as const}] : []),
    ...(voices ? [{name: `음성 ${voices}개`, to: 'script' as const}] : []),
    ...(empty ? [{name: `자료를 찾지 않은 장면 ${empty}개`, to: 'ask' as const}] : []),
    ...(left.length ? [{name: `장면 ${left.length}개`, to: 'scene' as const, scene: left[0]!.id}] : []),
    ...(view.watched ? [] : [{name: '전체 미리보기', to: 'play' as const}]),
  ];
}
/** 완성까지 남은 확인을 한곳에 보인다. 대본을 확정한 뒤부터 나온다 */
export function Remaining() {
  const t = useCurrent(), rows = ['topic', 'brief', 'directions', 'outline', 'shorts'].includes(t.page) || t.running !== null ? [] : remainingOf(t.data);
  if (!rows.length) return null;
  /** 지금 열리는 화면만 누를 수 있다. 자료와 편집은 대본을 확정하고 더빙해야 열린다(Project.tsx의 isOpen) */
  const {view} = t.data, opens = (to: string) => to !== t.page && (to === 'script' || (to === 'play' ? rows.length === 1 : view.confirmed && (view.dubbed || canPlay(t.data))));
  return (
    <section className={css.remaining} aria-label="완성까지 남은 확인"><b>완성까지 남은 확인</b>
      {rows.map(({name, to, scene}) => !opens(to) ? <span key={name}>{name}</span> : <button key={name} type="button" className={ui.link} onClick={() => (scene ? openScene(t, scene) : t.go(to as 'script'))}>{name}</button>)}
    </section>
  );
}
/** 왼쪽 아래의 한 줄. 몇 개를 더 보면 다음으로 가는지만 적는다 */
export function LeftToCheck() {
  const {data} = useCurrent(), n = toCheck(data).length + staleLines(data).length + unsureLines(data).length;
  return <p className={css.left}>{n ? <><b>{n}개 남음</b>모두 확인하면 편집으로 넘어갑니다.</> : <><b>남은 확인이 없습니다</b>{data.view.watched ? '고친 것이 있으면 영상을 다시 만들어 주세요.' : '편집으로 넘어갈 수 있습니다.'}</>}</p>;
}

import {useState} from 'react';
import {act, server, type ProjectData} from '../api.ts';
import {mediaOf} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {part, Thumb} from '../parts.tsx';
import {useCurrent} from '../project.tsx';
import {Button, clock, cx, Icon, Notice, Spinner, timeText, toast, ui} from '../ui.tsx';
import css from './Compare.module.css';

type Row = ProjectData['trials']['rows'][number];

/** 자료 요청을 바꾼 뒤, 걸리는 장면의 찾을 것과 자료를 전과 후로 보고 고른 장면만 바꾼다. 적용하기 전에는 장면이 바뀌지 않는다 */
export function Compare() {
  const t = useCurrent(), {data} = t, {trials, job, asks} = data, going = t.running === 'compare', [off, setOff] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState(false);
  const at = (id: string) => data.view.board.findIndex((b) => b.id === id), all = trials.rows.map((r) => ({...r, at: at(r.id)})).filter((r) => r.at >= 0).toSorted((a, b) => a.at - b.at), rows = all.filter((r) => r.changed), same = all.length - rows.length;
  const nowOf = (r: Row) => mediaOf(data, data.view.board[at(r.id)]!), fresh = (r: Row) => r.found && r.draft.pick !== null && r.draft.pick !== nowOf(r).scene?.pick, can = (r: Row) => !r.stale && (!r.found || fresh(r));
  const chosen = rows.filter((r) => can(r) && !(off[r.id] ?? r.own)), toFind = chosen.filter((r) => !r.found), stopped = job?.kind === 'compare' && ['limited', 'failed', 'interrupted'].includes(job.state) ? job : null, stale = !trials.fresh && !going, moved = rows.some((r) => r.stale), left = going || stale ? 0 : trials.left, locked = going || busy || t.running !== null;
  const again = async () => { setBusy(true); await t.run('compare'); setBusy(false); };
  const apply = async () => {
    setBusy(true);
    await t.settle();
    const made = await act(server.projects[':p'].trials.apply.$post({param: {p: t.id}, json: {scenes: chosen.map((r) => r.id)}}));
    await t.refresh();
    setBusy(false);
    if (!made) return;
    t.go('scenes');
    if (made.count) toast(`${made.count}개 장면의 자료를 바꿨습니다`, () => void act(server.projects[':p'].trials.undo.$post({param: {p: t.id}})).then(t.refresh));
  };
  const leave = async () => { await act(server.projects[':p'].trials.$delete({param: {p: t.id}})); await t.refresh(); t.go('check'); };
  const main = stale || moved ? <Button look="primary" icon="redo" disabled={locked} onClick={again}>바뀔 장면 다시 보기</Button>
    : left ? <Button look="primary" icon="play" disabled={locked} onClick={again}>이어서 하기</Button>
    : toFind.length ? <Button look="primary" icon="search" disabled={locked} onClick={() => t.run('compare', {scenes: toFind.map((r) => r.id)})}>선택한 {toFind.length}개 새 자료 찾기</Button>
    : <Button look="primary" icon="check" disabled={locked || (rows.length > 0 && !chosen.length)} onClick={apply}>{rows.length ? `선택한 ${chosen.length}개 장면에 적용` : '확인'}</Button>;
  const unable = asks.asks.flatMap((a) => (a.use === 'refined' ? a.refined?.left_out ?? [] : []));
  return (
    <ProjectFrame action={main}>
      <div className={css.two}>
        <div className={part.work}>
          <div className={css.title}><h2 className={part.title}>{going && !job?.total && !rows.length ? '바뀔 장면을 확인하고 있습니다' : rows.length ? `${rows.length}개 장면의 찾을 내용이 달라집니다` : '바뀌는 장면이 없습니다'}</h2><p className={ui.m}>{rows.length ? '선택한 장면만 바뀝니다. 적용하기 전에는 지금 자료가 그대로 있습니다.' : going ? '요청이 걸리는 장면마다 찾을 내용을 다시 정합니다.' : '지금 요청은 이미 반영되어 있거나 해당하는 장면이 없습니다.'}</p></div>
          {rows.length > 0 && <table className={css.rows}>
            <thead><tr><th><input type="checkbox" aria-label="모두 선택" disabled={locked} checked={rows.filter(can).every((r) => !(off[r.id] ?? r.own))} onChange={(e) => setOff(Object.fromEntries(rows.map((r) => [r.id, !e.target.checked])))} /></th><th>장면</th><th>지금</th><th>바꾼 뒤</th></tr></thead>
            <tbody>{rows.map((r) => {
              const {scene, picked} = nowOf(r), next = fresh(r) ? data.media.media.find((m) => m.id === r.draft.pick) : undefined, row = data.view.board[r.at]!, on = can(r) && !(off[r.id] ?? r.own), waiting = going && on && !r.found && Boolean(job?.resume?.options.scenes);
              return (
                <tr key={r.id} className={on ? undefined : css.out}>
                  <td><input type="checkbox" aria-label={`${r.at + 1}번 장면`} disabled={locked || !can(r)} checked={on} onChange={(e) => setOff({...off, [r.id]: !e.target.checked})} /></td>
                  <td><b>{r.at + 1}번</b> <span className={ui.s}>{clock(row.start)}</span><p>{row.text}</p>{r.own && <span className={ui.tag}>직접 정한 장면</span>}</td>
                  <td><Picture of={picked} /><p>{scene?.shows}</p></td>
                  <td>{next ? <Picture of={next} /> : <span className={css.none}>{waiting ? <Spinner /> : r.found ? '맞는 새 자료 없음' : '찾기 전'}</span>}<p>{r.draft.shows}</p>{r.found && !fresh(r) && <p className={ui.s}>{r.draft.reason}</p>}{next && !r.draft.sure && <span className={cx(ui.tag, ui.tagAsk)}>확인 필요</span>}</td>
                </tr>
              );
            })}</tbody>
          </table>}
        </div>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>적용할 장면 {chosen.length}개</h2><span className={ui.gap} />{going && <Spinner />}</div>
          <MonitorSlot />
          <div className={cx(part.scroll, css.side)}>
            {going && <p><b>{job?.step}</b> {job?.total ? <span className={ui.s}>{job.done} / {job.total}</span> : null}</p>}
            {stopped && <Notice tone={stopped.state === 'limited' ? 'ask' : 'bad'} icon="warn" title={stopped.error?.message ?? '작업실이 꺼져 중간에 멈췄습니다'}>{stopped.error?.next} {stopped.resets_at && `${timeText(stopped.resets_at)}에 초기화됩니다. `}찾은 것은 그대로 있습니다.{!left && <div style={{marginTop: 8}}><Button size="small" icon="play" disabled={locked} onClick={() => t.run('compare', stopped.resume?.options ?? {})}>이어서 하기</Button></div>}</Notice>}
            {stale && <Notice tone="ask" icon="warn" title="비교한 뒤에 요청이 바뀌었습니다">아래 내용은 앞의 요청으로 비교한 것입니다. 다시 보기를 눌러 주세요.</Notice>}
            {left > 0 && !moved && <Notice tone="ask" icon="clock" title={`아직 비교하지 않은 장면이 ${left}개 있습니다`}>이어서 하기를 눌러 모두 확인한 뒤에 적용할 수 있습니다. 앞에서 비교한 장면은 다시 하지 않습니다.</Notice>}
            {!stale && moved && <Notice tone="ask" icon="warn" title="비교한 뒤에 바뀐 장면이 있습니다">그 장면은 선택할 수 없습니다. 다시 보기를 누르면 지금 장면으로 비교합니다.</Notice>}
            {rows.some((r) => r.own) && <Notice icon="lock" title="직접 정한 장면은 선택을 빼 두었습니다">직접 고르거나 확인한 장면 {rows.filter((r) => r.own).length}개는 선택해야 바뀝니다.</Notice>}
            {toFind.length > 0 && !going && <p>먼저 고른 장면의 새 자료를 찾아 나란히 보여 드립니다. 그다음에 적용할 장면을 정합니다.</p>}
            {same > 0 && <p className={ui.s}>요청이 걸리지만 찾을 내용이 그대로인 장면 {same}개는 목록에 없습니다.</p>}
            {unable.map((x) => <Notice key={x.raw_part} icon="info" title={`“${x.raw_part}” 요청은 자료로 바꿀 수 없습니다`}>{x.why} {x.instead}<div style={{marginTop: 8}}><Button size="small" onClick={() => t.go('edit')}>편집 열기</Button></div></Notice>)}
          </div>
          <div className={part.foot}>{going ? <Button size="small" icon="x" onClick={t.stop}>중지</Button> : <Button icon="cl" disabled={locked} onClick={leave}>적용하지 않고 돌아가기</Button>}</div>
        </aside>
      </div>
    </ProjectFrame>
  );
}
const Picture = ({of: m}: {of: Parameters<typeof Thumb>[0]['of'] | undefined}) => (m ? <span className={css.picture} title={m.title}><Thumb of={m} bare /></span> : <span className={css.none}><Icon name="search" /></span>);

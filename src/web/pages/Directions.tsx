import {useState} from 'react';
import {isPaid} from '../../models.ts';
import {act, server, useSettings, type ProjectData} from '../api.ts';
import {EmptyStrip, ProjectFrame} from '../frame.tsx';
import {Later, useUsual} from '../later.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {AiNote, Bones, FileDialog, part, Places, RELATIONS, SourceDialog, SOURCES, Thumb, Todo} from '../parts.tsx';
import {useCurrent, type Media, type Tools} from '../project.tsx';
import {ReferenceButton} from '../reference.tsx';
import {Button, cx, Dialog, Icon, IconButton, Notice, Spinner, ui, type IconName} from '../ui.tsx';
import css from './Directions.module.css';
import {IdeaList} from './Topic.tsx';
import {NAMES, textOf} from '../../brief.ts';

type Direction = ProjectData['research']['directions'][number];
type Search = ProjectData['research']['searches'][number];
const SUPPLY = {many: '자료 많음', some: '자료 보통', few: '자료 부족'} as const;

/** 조사와 이야기 방향 */
export function Directions() {
  const t = useCurrent(), {research, media, view, script} = t.data, [more, setMore] = useState(false), [asking, setAsking] = useState(false);
  const strip = <EmptyStrip seconds={t.project.target_seconds} count={view.scenes} started />;
  if (t.running === 'research') return <ProjectFrame plan={strip} action={<Button look="primary" disabled>방향 선택</Button>}><Searching /></ProjectFrame>;
  if (!research.directions.length) return <ProjectFrame plan={strip} action={<Button look="primary" disabled={t.running !== null} onClick={() => t.run('research')}>다시 조사</Button>}><Short /></ProjectFrame>;

  const direction = research.directions.find((d) => d.id === t.project.direction) ?? research.directions[0]!, waiting = t.running !== null;
  const go = async (onward: boolean) => {
    if (t.project.direction !== direction.id) t.change({direction: direction.id}, 0);
    if (await t.run('outline', onward ? {onward, again: true} : {})) t.go('outline');
  };
  const skip = () => (script.lines.length ? setAsking(true) : void go(true));
  return (
    <ProjectFrame plan={strip} action={view.stale.research
      ? <Button look="warn" disabled={waiting} onClick={() => t.run('research')}>다시 조사</Button>
      : script.sections.length && !view.stale.outline && t.project.direction === direction.id
        ? <Button look="primary" onClick={() => t.go('outline')}>구성 보기</Button>
        : <Button look="primary" disabled={waiting} onClick={() => go(false)}>이 방향으로 구성 만들기</Button>}>
      <div className={cx(css.three, more && css.more)}>
        <div className={cx(part.pane, part.left)}>
          <div className={part.head}><h2>이야기 방향</h2><span className={ui.gap} />{t.running === 'more' ? <Spinner /> : <Button look="ghost" size="small" icon="redo" disabled={waiting} onClick={() => t.run('research')}>다른 방향 추천</Button>}</div>
          <MonitorSlot />
          <div role="radiogroup" aria-label="이야기 방향" style={{overflow: 'auto'}}>
            {research.directions.map((d) => (
              <button key={d.id} type="button" role="radio" aria-checked={d.id === direction.id} className={css.direction} onClick={() => t.change({direction: d.id}, 0)}>
                <h2>{d.title}</h2><p className={ui.m}>{d.summary}</p><Meter filled={goodOf(d, media.media).length / view.scenes} /><span className={ui.s}>{SUPPLY[d.supply]}</span>
              </button>
            ))}
          </div>
          <div className={part.foot}><Button size="small" icon="next" disabled={waiting} onClick={skip}>구성 건너뛰고 대본 쓰기</Button><ReferenceButton /></div>
        </div>
        <Detail key={direction.id} direction={direction} onMore={more ? undefined : () => setMore(true)} />
        {more && <More onClose={() => setMore(false)} />}
      </div>
      {asking && <Rewrite onClose={() => setAsking(false)} onYes={() => go(true)} />}
    </ProjectFrame>
  );
}

/** 잠근 항목이 조사한 사실과 어긋난다. 고치지 않고 알리기만 한다 */
function Conflicts() {
  const t = useCurrent(), {view: {conflicts}, project: {brief}} = t.data;
  if (!brief || !conflicts.length) return null;
  return (
    <div style={{marginTop: 14}}><Notice tone="ask" icon="warn" title="잠근 항목이 조사한 사실과 다릅니다">
      {conflicts.map((c) => <p key={c.item}><b>{NAMES[c.item]}</b> “{textOf(brief[c.item].value)}”<br />{c.note}</p>)}
      잠근 항목은 고치지 않았습니다. 그대로 두면 대본은 조사한 사실을 따릅니다.
      <div style={{marginTop: 8}}><Button size="small" icon="pen" onClick={() => t.go('brief')}>세부 항목 수정</Button></div>
    </Notice></div>
  );
}

/** 방향을 정한 뒤에 자료가 모자랄 때. 무엇이 부족하고 무엇을 할 수 있는지 */
export function Lacking({what}: {what: string}) {
  const t = useCurrent(), {research} = t.data, [open, setOpen] = useState(false);
  if (research.status !== 'need_material' || t.running !== null) return null;
  return (
    <div style={{marginBottom: 16}}>
      <Notice tone="bad" icon="warn" title={`자료가 부족해 ${what} 만들지 못했습니다`}>
        {research.missing.length > 0 && <><b>더 있어야 하는 것</b> {research.missing.join(', ')}<br /></>}
        근거가 될 글을 추가하고 다시 만들거나, 다른 방향을 골라 주세요. 지금까지 만든 것은 그대로입니다.
        <div className={part.row} style={{marginTop: 8}}><Button size="small" icon="file" onClick={() => setOpen(true)}>내 글 추가</Button>{t.page !== 'directions' && <Button size="small" icon="cl" onClick={() => t.go('directions')}>방향 다시 선택</Button>}</div>
      </Notice>
      {open && <SourceDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

/** 이미 쓴 대본을 새로 쓰기 전에 묻는 창 */
export const Rewrite = ({onClose, onYes}: {onClose: () => void; onYes: () => void}) => (
  <Dialog title="대본을 다시 작성할까요?" width={520} onClose={onClose} foot={<><Button look="primary" icon="check" onClick={() => { onClose(); onYes(); }}>대본 다시 작성</Button><span className={ui.gap} /><Button autoFocus onClick={onClose}>취소</Button></>}>
    <p>지금 구성으로 대본을 처음부터 씁니다. 고친 문장, 더빙, 효과음은 지워지고 다시 정해야 합니다.</p>
    <p className={ui.s} style={{marginTop: 8}}>끝난 뒤 되돌리기를 누르면 이전 대본과 더빙, 효과음으로 돌아옵니다.</p>
  </Dialog>
);

const goodOf = (d: Direction, media: Media[]) => d.media_ids.map((id) => media.find((m) => m.id === id)).filter((m) => m?.relation === 'real' || m?.relation === 'related');
const Meter = ({filled}: {filled: number}) => <span className={css.meter} aria-hidden="true">{Array.from({length: 11}, (_, i) => <i key={i} className={i < Math.round(Math.min(1, filled) * 11) ? css.filled : undefined} />)}</span>;

function Detail({direction: d, onMore}: {direction: Direction; onMore?: () => void}) {
  const t = useCurrent(), {research, media: {media}, view, asks} = t.data, ai = useSettings().data?.settings.ai, paid = ai && [ai.main, ai.light].some((c) => isPaid(c, ai.custom)), [filter, setFilter] = useState<'all' | keyof typeof RELATIONS>('all');
  const picked = d.media_ids.map((id) => media.find((m) => m.id === id)).filter((m): m is Media => Boolean(m)), own = media.filter((m) => m.source === 'mine' && !d.media_ids.includes(m.id)), all = [...own, ...picked];
  const shown = all.filter((m) => (filter === 'all' ? m.relation !== 'reference' : m.relation === filter)), extra = filter === 'all' ? all.filter((m) => m.relation === 'reference') : [];
  const kinds: [string, number][] = [['사진', all.filter((m) => m.kind === 'photo').length], ['영상 클립', all.filter((m) => m.kind === 'clip').length], ['글', d.source_ids.length]], most = Math.max(1, ...kinds.map(([, n]) => n));
  const from = [...new Set(all.map((m) => SOURCES[m.source]))].join(', '), asked = all.filter((m) => m.use === 'ask');
  return (
    <div className={part.work}><div className={css.detail}>
      <Lacking what="구성을" />
      <AiNote>찾은 자료를 바탕으로 AI가 작성</AiNote>
      <h2 className={part.title}>{d.title}</h2><p style={{fontSize: 15, marginTop: 4}}>{d.summary}</p><p className={ui.m}>{d.reason}</p>
      {research.premise && !research.premise.ok && <div style={{marginTop: 14}}><Notice tone="ask" icon="warn" title="적은 내용이 조사한 사실과 다릅니다">{research.premise.note}</Notice></div>}
      <Conflicts />
      <div className={css.found}><h2>찾은 자료 {all.length}개</h2>{from && <span className={ui.s}>찾은 곳: {from}</span>}<span className={ui.gap} />{onMore && <Button icon="search" onClick={onMore}>자료 더 찾기</Button>}</div>
      <Trouble searches={research.searches} />
      {all.length > 0 && <div className={css.chips}>
        {(['all', 'real', 'related', 'reference'] as const).filter((k) => k === 'all' || all.some((m) => m.relation === k)).map((k) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === 'all' ? '전체' : RELATIONS[k]}</button>)}
        <span className={ui.s}>쓰고 싶은 자료를 누르면 담아 둡니다</span>
      </div>}
      <Grid media={shown} />
      {extra.length > 0 && <><h3 style={{margin: '20px 0 2px'}}>참고 화면 {extra.length}개</h3><p className={ui.s} style={{marginBottom: 8}}>분위기를 보여 줄 때 잠깐 넣을 수 있는 일반 화면입니다. 그날의 실제 자료는 아닙니다.</p><Grid media={extra} /></>}
      {asked.length > 0 && <p className={ui.s} style={{marginTop: 10}}>이용 조건을 확인해야 하는 자료가 {asked.length}개 있습니다. 자료 단계에서 하나씩 확인합니다.</p>}
      <div className={css.summary}>
        <div><h3>자료 종류</h3><div className={part.bars}>{kinds.map(([name, n]) => [<span key={name}>{name}</span>, <div key={`${name}b`}><i style={{width: `${(n / most) * 100}%`}} /></div>, <span key={`${name}n`}>{n}</span>])}</div></div>
        <div><h3 style={{marginBottom: 10}}>이 방향으로 만들면</h3><dl className={ui.facts}><dt>자료가 있는 장면</dt><dd>약 {view.scenes}개 중 {Math.min(view.scenes, goodOf(d, media).length)}개</dd><dt>예상 비용</dt><dd>{paid ? '단계마다 시작하기 전에 표시' : '0달러'}</dd></dl></div>
      </div>
      <details style={{marginTop: 18}}><summary><b>읽은 글과 사용한 검색어</b></summary><Read research={research} /></details>
      {research.notes.length > 0 && <details style={{marginTop: 10}}><summary><b>조사하면서 확인한 점</b> <span className={ui.s}>자료마다 다르게 적힌 내용 등 {research.notes.length}개</span></summary><ul className={css.notes}>{research.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
      {asks.sources !== 'auto' && <p className={ui.s} style={{marginTop: 8}}>찾을 곳을 직접 골라 두었습니다: {asks.sources.map((s) => SOURCES[s]).join(', ')}</p>}
    </div></div>
  );
}

const useKeep = (t: Tools) => async (m: Media) => {
  await act(server.projects[':p'].media[':m'].$patch({param: {p: t.id, m: m.id}, json: {keep: !m.keep}}));
  await t.refresh();
};
function Grid({media}: {media: Media[]}) {
  const keep = useKeep(useCurrent());
  return (
    <div className={css.grid}>{media.map((m) => (
      <button key={m.id} type="button" className={css.media} aria-pressed={m.keep} title={[m.title, m.relation_reason, `출처: ${m.credit || SOURCES[m.source]}`].filter(Boolean).join('\n')} onClick={() => keep(m)}>
        <Thumb of={m}><span className={css.pick}><Icon name={m.keep ? 'check' : 'plus'} /></span></Thumb><span className={ui.s}>{m.title}</span>
      </button>
    ))}</div>
  );
}

const wordsOf = (list: Search[]) => [...new Set(list.map((s) => s.q))];
/** 찾아보지 못한 것. 0개와 다르므로 따로 알린다 */
function Trouble({searches}: {searches: Search[]}) {
  const t = useCurrent(), missed = searches.filter((s) => s.state === 'busy' || s.state === 'failed'), noKey = searches.some((s) => s.state === 'no_key');
  if (!missed.length && !noKey) return null;
  return (
    <div style={{display: 'grid', gap: 8, marginBottom: 12}}>
      {missed.length > 0 && <Notice tone="ask" icon="warn" title={`찾아보지 못한 검색어가 ${wordsOf(missed).length}개 있습니다`}>{[...new Set(missed.map((s) => `${SOURCES[s.source]}${s.state === 'busy' ? '가 바빠서 답하지 않았습니다.' : '에 연결하지 못했습니다.'}`))].join(' ')} 자료가 없다는 뜻은 아닙니다.<div style={{marginTop: 8}}><Button size="small" icon="redo" disabled={t.running !== null} onClick={() => t.run('more', {q: wordsOf(missed).slice(0, 4).join(', ')})}>다시 찾기</Button></div></Notice>}
      {noKey && <Notice title="Pixabay에서는 찾지 않았습니다">설정에서 무료 API 키를 넣으면 음식, 도시처럼 흔한 장면도 찾습니다.</Notice>}
    </div>
  );
}
const resultOf = (s: Search) => ({ok: `${s.found}개`, no_key: 'API 키 없음', busy: '찾아보지 못함', failed: '찾아보지 못함'})[s.state];
const Read = ({research: {pages, searches}}: {research: ProjectData['research']}) => (
  <ul className={part.list} style={{marginTop: 8}}>
    {pages.map((p) => <li key={p.id} className={p.state === 'ok' ? undefined : part.none}><Icon name={p.state === 'ok' ? 'doc' : 'x'} /><span>{p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.title}</a> : p.title}<small>{p.state === 'ok' ? p.why : '페이지를 열지 못했습니다'}</small></span><span className={ui.s}>{p.by === 'user' ? '직접 추가' : ''}</span></li>)}
    {searches.map((s) => <li key={`${s.source}${s.q}`} className={s.found ? undefined : part.none}><Icon name={s.found ? 'search' : 'x'} /><span>{s.q}<small>{SOURCES[s.source]}</small></span><span className={ui.s}>{resultOf(s)}</span></li>)}
  </ul>
);

/* ───────── 자료 더 찾기 ───────── */

function More({onClose}: {onClose: () => void}) {
  const t = useCurrent(), {asks, media, job} = t.data, [q, setQ] = useState(''), [url, setUrl] = useState(''), [file, setFile] = useState(false), auto = asks.sources === 'auto', busy = t.running !== null;
  const addUrl = async () => { if (await act(server.projects[':p'].media.$post({param: {p: t.id}, json: {url: url.trim()}}))) setUrl(''); await t.refresh(); };
  const none = !auto && !asks.sources.length && !asks.reference_ok;
  return (
    <aside className={cx(part.pane, part.right)}>
      <div className={part.head}><h2>자료 더 찾기</h2><span className={ui.gap} /><IconButton icon="x" label="닫기" onClick={onClose} /></div>
      <div className={part.scroll}>
        <form onSubmit={(e) => { e.preventDefault(); void t.run('more', {q}); }}>
          <label className={ui.label} htmlFor="more">찾을 내용</label>
          <div className={part.row}><input id="more" className={ui.input} placeholder="예: 존 영의 아침 식사, 스테이크" maxLength={200} value={q} onChange={(e) => setQ(e.target.value)} />{t.running === 'more' ? <Button icon="x" onClick={t.stop}>중지</Button> : <Button type="submit" look="primary" disabled={!q.trim() || busy || none}>검색</Button>}</div>
          <p className={ui.s} style={{marginTop: 6}}>{t.running === 'more' ? `${job?.step} 중${job?.total ? ` ${job.done}/${job.total}` : ''}` : none ? '찾을 곳을 하나 이상 골라 주세요.' : job?.kind === 'more' && job.state === 'done' ? `${job.step}를 더했습니다` : '쉼표로 나누면 따로 찾습니다. 영어로 적으면 더 많이 나옵니다.'}</p>
        </form>
        <div className={part.field}><b>찾을 곳</b>
          <Places />
        </div>
        <label className={css.reference}><span><b>참고 화면도 찾기</b><br /><span className={ui.s}>이야기와 어울리는 일반 사진과 영상</span></span><input type="checkbox" className={part.switch} checked={asks.reference_ok} onChange={(e) => t.setPlaces({reference_ok: e.target.checked})} /></label>
        <div className={part.field}><b>직접 추가</b>
          <div className={part.row}><input className={ui.input} placeholder="사진 주소 붙여넣기" aria-label="사진 주소" value={url} onChange={(e) => setUrl(e.target.value)} /><Button disabled={!url.trim()} onClick={addUrl}>추가</Button></div>
          <div style={{marginTop: 8}}><Button icon="up" onClick={() => setFile(true)}>내 파일 추가</Button></div>
        </div>
        <div className={part.box}><h3>자료 표시</h3>{([['real', '그 사람, 그 사건, 그 장소를 찍은 자료'], ['related', '비슷하지만 다른 때나 다른 사람의 자료'], ['reference', '분위기를 보여 주는 일반 화면']] as const).map(([k, about]) => <p key={k} className={css.legend}><span className={cx(ui.tag, part[k])}>{RELATIONS[k]}</span><span className={ui.s}>{about}</span></p>)}</div>
      </div>
      <div className={cx(part.foot, ui.s)}>담아 둔 자료 {media.media.filter((m) => m.keep || m.source === 'mine').length}개는 장면을 만들 때 먼저 씁니다</div>
      {file && <FileDialog onClose={() => setFile(false)} />}
    </aside>
  );
}

/* ───────── 조사하는 동안 ───────── */

const STEPS: [string, string][] = [['주제 이해', '주제 이해'], ['자료 조사', '웹과 자료 사이트에서 자료 조사'], ['세부 항목을 자료와 비교', '세부 항목을 자료와 비교'], ['이야기 방향 작성', '이야기 방향 3개 작성']];
function Searching() {
  const t = useCurrent(), usual = useUsual(), {job, media: {media}, research, project: {brief}} = t.data, steps = STEPS.filter(([id]) => brief || id !== '세부 항목을 자료와 비교'), at = Math.max(0, steps.findIndex(([id]) => id === job?.step));
  return (
    <div className={css.three}>
      <div className={cx(part.pane, part.left)}>
        <div className={part.head}><h2>이야기 방향</h2><span className={ui.gap} /><Spinner /></div>
        <MonitorSlot />
        <div>{[0, 1, 2].map((i) => <div key={i} className={css.direction}><Bones widths={['82%', '95%', '60%']} /></div>)}</div>
        <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>
      </div>
      <div className={part.work}><div className={css.detail}>
        <h2 className={part.title}>자료를 조사하고 있습니다</h2>
        <p className={ui.m} style={{marginTop: 4}}>자료가 있는 이야기만 방향으로 추천합니다. {usual}.{job?.total ? ` 검색어 ${job.done}/${job.total}` : ''}</p>
        <div style={{margin: '14px 0 18px', maxWidth: 420}}><Todo steps={steps.map(([, name]) => name)} at={at} /><Later /></div>
        {research.pages.length > 0 && <p className={ui.s} style={{marginBottom: 10}}>읽을 글 {research.pages.length}개, 찾은 사진과 영상 {media.length}개</p>}
        <div className={css.grid}>{media.slice(-16).map((m) => <Thumb key={m.id} of={m} />)}{Array.from({length: Math.max(0, 12 - media.length)}, (_, i) => <span key={i} className={cx(part.thumb, part.waiting)} />)}</div>
      </div></div>
    </div>
  );
}

/* ───────── 자료가 모자랄 때 ───────── */

function Short() {
  const t = useCurrent(), {research, media: {media}} = t.data, [open, setOpen] = useState<'source' | 'file' | null>(null);
  const texts = research.pages.filter((p) => p.state === 'ok').length, pictures = media.filter((m) => m.relation === 'real' || m.relation === 'related' || m.source === 'mine').length;
  const rows: [IconName, string, string, number, number][] = [['doc', '사실을 확인할 글', '공식 기록, 기사, 직접 물어보고 적은 메모', 3, texts], ['photo', '장면에 넣을 사진이나 영상', '직접 찍은 사진. 사람이 나오면 허락을 받아야 합니다', 8, pictures]];
  return (
    <div className={css.two}>
      <div className={part.work}><div className={css.short}>
        <h2 className={part.title}>{t.data.job?.state === 'done' || research.status === 'need_material' ? '이 주제는 자료가 부족합니다' : '조사를 끝내지 못했습니다'}</h2>
        <p className={ui.m} style={{marginTop: 4, fontSize: 15}}>{research.status === 'need_material' ? `사실을 확인할 글을 ${texts}개 찾았습니다. 이대로 만들면 사실과 다른 내용이 섞일 수 있어 멈췄습니다. 사용한 비용은 없습니다.` : '지금까지 찾은 것은 저장되어 있습니다. 다시 조사하면 이어서 합니다.'}</p>
        <div className={css.topic}>{t.project.topic}</div>
        {research.premise && !research.premise.ok && <div style={{marginTop: 14}}><Notice tone="ask" icon="warn" title="적은 내용이 조사한 사실과 다릅니다">{research.premise.note}</Notice></div>}
        <h2 className={css.heading}>이 주제로 만들려면</h2>
        <table className={css.needs}><tbody>{rows.map(([icon, name, about, need, have]) => <tr key={name}><td><Icon name={icon} /></td><td><b>{name}</b><br /><span className={ui.s}>{about}</span></td><td>{need}개 필요, <b>{have}개 있음</b></td></tr>)}</tbody></table>
        {research.missing.length > 0 && <p style={{marginTop: 12}}><b>더 있어야 하는 것</b> {research.missing.join(', ')}</p>}
        <div className={part.row} style={{marginTop: 18}}><Button look="primary" icon="file" onClick={() => setOpen('source')}>내 글 추가</Button><Button icon="up" onClick={() => setOpen('file')}>내 사진과 영상 추가</Button><Button icon="pen" onClick={() => t.go('topic')}>주제 수정</Button></div>
        <IdeaList short />
      </div></div>
      <aside className={cx(part.pane, part.right)}><div className={part.head}><h2>조사 결과</h2></div><MonitorSlot /><div className={part.scroll}><Trouble searches={research.searches} /><Read research={research} /></div></aside>
      {open === 'source' && <SourceDialog onClose={() => setOpen(null)} />}
      {open === 'file' && <FileDialog onClose={() => setOpen(null)} />}
    </div>
  );
}

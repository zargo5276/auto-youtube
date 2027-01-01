import {useState, type FormEvent, type MouseEvent} from 'react';
import {Link, useLocation} from 'wouter';
import type {Format} from '../../schema.ts';
import {moneyText, NAME, nameOf, usesClaude} from '../../models.ts';
import {act, client, read, server, useHome, usePlan, useProject, useSettings, useTemplates, type Home as HomeData, type Video} from '../api.ts';
import {mediaOf, unsearchedText} from '../board.tsx';
import {Sample, templateImages} from '../film.tsx';
import {HomeFrame} from '../frame.tsx';
import {morphFrom, rearrange} from '../morph.ts';
import {EXAMPLE, END, poster} from '../example.ts';
import {HERE, SITE} from '../site.ts';
import {tourPage, useCopyExample} from '../tour.tsx';
import {Button, clock, cx, dayText, Dialog, formatName, Icon, IconButton, Notice, Segmented, toast, ui} from '../ui.tsx';
import css from './Home.module.css';

const pageOf = (v: {id: string; page?: string}) => `/p/${v.id}/${v.page ?? 'topic'}`;

export function Home() {
  const {data, error} = useHome();
  const empty = data && !data.videos.length && !data.lost.length && !data.broken.length;
  return (
    <HomeFrame title="내 영상">
      {error ? <div className={css.page}><Notice tone="bad" icon="warn" title="영상 목록을 불러오지 못했습니다">{error.message}</Notice></div>
        : !data ? <div className={css.page} />
        : empty ? <First example={data.example !== null} /> : <Videos {...data} />}
    </HomeFrame>
  );
}

function useCreate() {
  const [, go] = useLocation();
  return async (topic: string, format: Format) => {
    const made = await act(server.projects.$post({json: {topic, format}}));
    if (made) go(pageOf(made));
  };
}

/** 서버에는 Claude 구독이 없다. 처음 쓰는 사람이 조사를 누른 뒤에야 알지 않게 먼저 알린다 */
function NeedAi() {
  const {data} = useSettings();
  if (!SITE || !data || !usesClaude(data.settings.ai)) return null;
  return <div style={{marginBottom: 16}}><Notice tone="ask" icon="warn" title="글을 쓸 AI를 먼저 골라 주세요"><Link href="/settings#ai">설정의 글 AI</Link>에서 무료 Gemini나 다른 AI를 고르고 API 키를 넣으면 조사와 대본을 시작할 수 있습니다.</Notice></div>;
}

function NewVideo({big}: {big?: boolean}) {
  const [topic, setTopic] = useState(''), [format, setFormat] = useState<Format>('long'), [busy, setBusy] = useState(false), create = useCreate();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await create(topic, format);
    setBusy(false);
  };
  return (
    <form className={cx(css.make, big && css.big)} onSubmit={submit}>
      <input aria-label="새 영상의 주제" placeholder="어떤 영상을 만들까요?" autoComplete="off" value={topic} onChange={(e) => setTopic(e.target.value)} />
      <Segmented label="영상 형식" value={format} onChange={setFormat} options={[{value: 'long', text: '가로', icon: 'land'}, {value: 'short', text: '세로', icon: 'port'}]} />
      <Button type="submit" look="primary" size="large" icon="plus" disabled={busy}>새 영상</Button>
    </form>
  );
}

/* ───────── 목록 ───────── */

const tagOf = {ing: '제작 중', stopped: '멈춤', done: '완성'} as const;
const Tag = ({video: v}: {video: Video}) => <span className={cx(ui.tag, v.status === 'done' && ui.tagGood, v.status === 'stopped' && ui.tagBad)}>{v.status === 'stopped' && <Icon name="warn" />}{tagOf[v.status]}</span>;
/** 쓴 돈이 있을 때만 적는다 */
const spentText = (v: Video) => (v.spent.usd > 0 || v.spent.unknown ? `사용 금액 ${moneyText(v.spent)}` : null);
const about = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(', ');
/** 누르기 전에 미리 받아 두면 그림이 끊기지 않고 이어진다 */
const warm = (v: Video) => void client.prefetchQuery({queryKey: ['project', v.id], queryFn: () => read(server.projects[':p'].$get({param: {p: v.id}})), staleTime: 30_000});
const opening = (v: Video) => ({onPointerEnter: () => warm(v), onFocus: () => warm(v), onClick: (e: MouseEvent<HTMLElement>) => morphFrom(e.currentTarget.querySelector<HTMLElement>('[data-picture]'))});

function Videos({videos, broken, lost}: HomeData) {
  const [show, setShow] = useState<'all' | 'ing' | 'done'>('all'), [look, setLook] = useState<'grid' | 'list'>('grid');
  const [help, setHelp] = useState(false), [managed, setManaged] = useState<Video | null>(null);
  // 방금 시작해 아직 그림이 없는 영상은 한 줄로 두고, 그림이 있는 영상을 크게 보인다
  const fresh = videos[0] && !videos[0].thumb ? videos[0] : undefined, hero = videos.find((v) => v.thumb);
  const others = videos.filter((v) => v !== fresh && v !== hero).filter((v) => show === 'all' || (show === 'done') === (v.status === 'done'));
  const lostHere = show === 'all' ? lost : [], brokenHere = show === 'all' ? broken : [], nothing = !others.length && !lostHere.length && !brokenHere.length;
  return (
    <div className={css.page}><div className={css.inner}>
      <NeedAi /><NewVideo />
      {fresh && <Started video={fresh} onManage={() => setManaged(fresh)} />}
      {hero && <Hero key={hero.id} video={hero} onManage={() => setManaged(hero)} />}
      {(!nothing || show !== 'all') && <div className={css.heading}>
        <h2>다른 영상</h2><span className={ui.gap} />
        <Segmented label="진행 상태" value={show} onChange={setShow} options={[{value: 'all', text: '전체'}, {value: 'ing', text: '제작 중'}, {value: 'done', text: '완성'}]} />
        <span className={css.looks}><Segmented label="보는 방법" value={look} onChange={setLook} options={[{value: 'grid', text: '그리드', icon: 'grid'}, {value: 'list', text: '목록', icon: 'list'}]} /></span>
      </div>}
      {look === 'list' && others.length > 0 && (
        <table className={css.list}>
          <thead><tr><th>제목</th><th>형식</th><th>길이</th><th>진행 상태</th><th>사용 금액</th><th>수정한 날</th><th /></tr></thead>
          <tbody>{others.map((v) => (
            <tr key={v.id}><td><Link href={pageOf(v)}>{v.title}</Link></td><td>{formatName[v.format]}{v.from !== null && <><br /><span className={ui.s}>“{v.from}”에서 만든 쇼츠</span></>}</td><td>약 {clock(v.seconds)}</td><td>{v.stage}{v.asks > 0 && <><br /><AsksLink video={v} /></>}</td><td>{spentText(v) ? moneyText(v.spent) : '없음'}</td><td>{dayText(v.updated)}</td><td><IconButton icon="more" label={`${v.title} 관리`} onClick={() => setManaged(v)} /></td></tr>
          ))}</tbody>
        </table>
      )}
      {nothing && show !== 'all' && <p className={cx(ui.s, css.none)}>{show === 'done' ? '완성한 영상이 아직 없습니다.' : '제작 중인 다른 영상이 없습니다.'}</p>}
      <div className={css.grid}>
        {look === 'grid' && others.map((v) => (
          <div key={v.id} className={css.card} data-card={v.id}>
            <Link href={pageOf(v)} className={css.open} {...opening(v)}>
              <span className={cx(css.thumb, !v.thumb && css.blank)}>{v.thumb ? <Picture video={v} /> : <Icon name={v.format === 'long' ? 'land' : 'port'} size={26} />}<span className={cx(ui.tag, ui.tagDark)}>{clock(v.seconds)}</span></span>
              <span className={css.words}><b>{v.title}</b><span className={css.line}>{about(v.status === 'stopped' ? '멈춤' : v.stage, dayText(v.updated), spentText(v))}</span>{v.from !== null && <span className={css.line}>“{v.from}”에서 만든 쇼츠</span>}</span>
            </Link>
            {v.asks > 0 && <AsksLink video={v} />}
            <IconButton icon="more" label={`${v.title} 관리`} className={css.menu} onClick={() => setManaged(v)} />
          </div>
        ))}
        {lostHere.map((v) => (
          <div key={v.id} className={cx(css.card, css.lost)}>
            <div className={cx(css.thumb, css.missing)}><Icon name="fold" size={26} /></div>
            <div className={css.words}><b>{v.title}</b><span className={cx(css.line, css.bad)}>프로젝트 폴더를 찾을 수 없습니다</span>
            <div className={css.small}>
              {!SITE && <Button size="small" icon="search" onClick={() => { void act(server.open.$post()); toast('폴더를 옮겼다면 이 안으로 되돌려 주세요. 되돌리면 목록에 다시 나옵니다'); }}>폴더 찾기</Button>}
              <Button size="small" onClick={() => void act(server.library[':p'].$delete({param: {p: v.id}}))}>목록에서 제거</Button>
            </div></div>
          </div>
        ))}
        {brokenHere.map((v) => (
          <div key={v.id} className={cx(css.card, css.lost)}>
            <div className={cx(css.thumb, css.missing)}><Icon name="warn" size={26} /></div>
            <div className={css.words}><b>{v.id}</b><span className={cx(css.line, css.bad)} title={v.message}>{v.message}</span>
            {!SITE && <div className={css.small}><Button size="small" icon="fold" onClick={() => void act(server.projects[':p'].open.$post({param: {p: v.id}}))}>폴더 열기</Button></div>}</div>
          </div>
        ))}
      </div>
      <p className={css.from}>{SITE ? '서버에 저장된 영상입니다.' : '이 PC의 프로젝트 폴더에서 불러온 목록입니다.'} <button type="button" className={ui.link} onClick={() => setHelp(true)}>어떻게 저장되나요?</button></p>
      {help && <SaveHelp video={videos[0]} onClose={() => setHelp(false)} />}
      {managed && <Manage video={managed} onClose={() => setManaged(null)} />}
    </div></div>
  );
}

const AsksLink = ({video: v}: {video: Video}) => <Link href={`/p/${v.id}/ask`} className={cx(ui.link, css.asks)}>{unsearchedText(v.asks)}</Link>;
/** 첫 장면의 자료 */
const Picture = ({video: v}: {video: Video}) => <img data-picture src={`/api/media/${v.id}/thumb/${v.thumb}`} alt="" className={cx(css.picture, v.format !== 'long' && css.tall)} />;
/** 멈춘 일은 어디까지 했는지 함께 적는다 */
const Say = ({video: v}: {video: Video}) => <><b>{v.say[0]}</b>{v.status === 'stopped' && v.progress && v.progress.done > 0 && <>. {v.progress.total}개 중 {v.progress.done}개를 마쳤습니다</>}</>;

/** 아직 보여 줄 그림이 없는 영상 한 줄 */
function Started({video: v, onManage}: {video: Video; onManage: () => void}) {
  return (
    <section className={css.started} aria-label="방금 시작한 영상" data-card={v.id}>
      <Tag video={v} /><div><h2>{v.title}</h2><span><Say video={v} />{v.status === 'stopped' && <>. {v.say[1]}</>}{v.asks > 0 && <> <AsksLink video={v} /></>}</span></div>
      <Link href={pageOf(v)} className={css.go} onPointerEnter={() => warm(v)}>이어서 작업하기<Icon name="cr" /></Link>
      <IconButton icon="more" label={`${v.title} 관리`} onClick={onManage} />
    </section>
  );
}

/** 가장 최근의 영상. 그림 아래에 장면을 차례로 놓아 무엇을 만들었는지 바로 보인다 */
function Hero({video: v, onManage}: {video: Video; onManage: () => void}) {
  const [, go] = useLocation(), {data} = useProject(v.id), rows = data?.view.board ?? [], done = v.status === 'done';
  // 길면 고르게 뽑아 한 줄에 놓는다
  const some = rows.length > 14 ? Array.from({length: 14}, (_, i) => rows[Math.round((i * (rows.length - 1)) / 13)]!) : rows;
  return (
    <section className={css.hero} aria-label="최근에 작업한 영상" data-card={v.id}>
      <div className={css.show}>
        <Link href={pageOf(v)} className={css.screen} aria-label="최근에 작업한 영상 열기" {...opening(v)}><Picture video={v} /><span className={cx(ui.tag, ui.tagDark)}>{clock(v.seconds)}</span></Link>
        <div className={css.frames} aria-hidden="true">{some.map((row) => { const {picked} = mediaOf(data!, row); return <span key={row.id}>{picked?.thumb && <img src={`/api/media/${v.id}/thumb/${picked.id}`} alt="" loading="lazy" />}</span>; })}</div>
      </div>
      <div className={css.about}>
        <Tag video={v} />
        <h1>{v.title}</h1>
        <p className={css.meta}>{about(formatName[v.format], rows.length > 0 && `${rows.length}장면`, done ? `${dayText(v.updated)} 만듦` : `${dayText(v.updated)} 수정`, spentText(v))}</p>
        {v.from !== null && <p className={ui.s}>“{v.from}”에서 만든 쇼츠</p>}
        {!done && <p className={css.now}><Say video={v} /><br />{v.say[1]}</p>}
        {v.asks > 0 && <p><AsksLink video={v} /></p>}
        {v.status === 'stopped' && v.progress && <div className={css.progress}><i style={{width: `${(v.progress.done / v.progress.total) * 100}%`}} /></div>}
        <div className={css.acts}>
          {done ? <><Button look="primary" size="large" icon="play" onClick={() => go(`/p/${v.id}/done`)}>영상 보기</Button><Button size="large" className={css.pc} onClick={() => go(`/p/${v.id}/edit`)}>편집 열기</Button></>
            : <Button look="primary" size="large" onClick={() => go(pageOf(v))}>이어서 작업하기</Button>}
          <IconButton icon="more" label={`${v.title} 관리`} onClick={onManage} />
        </div>
        {done && v.format === 'long' && <Link href={`/p/${v.id}/shorts`} className={cx(css.shorts, css.pc)}>쇼츠로 바꾸기</Link>}
      </div>
    </section>
  );
}

/* ───────── 창 ───────── */

function Manage({video: {id, title}, onClose}: {video: Video; onClose: () => void}) {
  const [renaming, setRenaming] = useState(false), [name, setName] = useState(title), param = {p: id};
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(server.projects[':p'].$patch({param, json: {title: name}}))) onClose();
  };
  const copy = async () => {
    onClose();
    if (await act(server.projects[':p'].copy.$post({param}))) toast('복사본을 만들었습니다');
  };
  const trash = async () => {
    onClose();
    // 휴지통으로 옮겼다는 답이 온 뒤의 목록으로 한 번에 바꾼다
    let moved = false;
    await rearrange(async () => { moved = (await act(server.projects[':p'].trash.$post({param}))) !== undefined; if (moved) await client.refetchQueries({queryKey: ['home']}); });
    if (moved) toast('휴지통으로 옮겼습니다', () => void act(server.trash[':p'].restore.$post({param})));
  };
  if (renaming) {
    return (
      <Dialog title="이름 변경" width={420} onClose={onClose}>
        <form onSubmit={rename}>
          <input className={ui.input} aria-label="영상 이름" value={name} maxLength={100} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
          <div className={ui.row} style={{gap: 8, marginTop: 14}}><Button onClick={onClose}>취소</Button><span className={ui.gap} /><Button type="submit" look="primary" disabled={!name.trim()}>저장</Button></div>
        </form>
      </Dialog>
    );
  }
  return (
    <Dialog title={title} width={380} onClose={onClose}>
      <div className={css.actions}>
        <Button icon="pen" onClick={() => setRenaming(true)}>이름 변경</Button>
        <Button icon="copy" onClick={copy}>복사본 만들기</Button>
        {!SITE && <Button icon="fold" onClick={() => { onClose(); void act(server.projects[':p'].open.$post({param})); }}>프로젝트 폴더 열기</Button>}
        <Button icon="trash" onClick={trash}>휴지통으로 이동</Button>
      </div>
      <p className={ui.s} style={{marginTop: 12}}>휴지통으로 옮긴 영상은 설정의 저장에서 복원하거나 완전히 삭제할 수 있습니다.{SITE && ' 30일이 지나면 저절로 삭제됩니다.'}</p>
    </Dialog>
  );
}

function SaveHelp({video, onClose}: {video?: Video; onClose: () => void}) {
  const [, go] = useLocation();
  return (
    <Dialog title="내 영상은 어떻게 저장되나요?" onClose={onClose} foot={
      <>{!SITE && <Button icon="fold" onClick={() => void act(server.open.$post())}>폴더 열기</Button>}<Button icon="gear" onClick={() => go('/settings#save')}>저장 설정</Button><span className={ui.gap} /><Button look="primary" onClick={onClose}>확인</Button></>
    }>
      <p>영상을 만들 때마다 {HERE}에 <b>프로젝트 폴더</b>가 하나씩 생깁니다. “내 영상”은 이 폴더들을 읽어 보여 줍니다.</p>
      <div className={css.folder}>
        <p><Icon name="fold" /><b>{video?.title ?? '새 영상'}</b> {!SITE && <span className={ui.s}>data\projects\{video?.id}</span>}</p>
        <p><Icon name="doc" />대본과 구성</p><p><Icon name="photo" />선택한 자료의 복사본</p><p><Icon name="mic" />더빙 음성</p><p><Icon name="film" />완성 영상</p>
      </div>
      <ul className={css.points}>
        <li><Icon name="check" /><span>{SITE ? '이 PC에는 저장하지 않습니다. 필요한 파일은 다운로드해 주세요' : 'PC에 있는 다른 동영상을 찾아보지 않습니다'}</span></li>
        <li><Icon name="check" /><span>{SITE ? '로그인한 사람만 볼 수 있습니다' : '인터넷에 올리지 않습니다'}</span></li>
        <li><Icon name="info" /><span>완성된 MP4 파일만으로는 다시 편집할 수 없습니다. 프로젝트 폴더가 있어야 합니다</span></li>
      </ul>
    </Dialog>
  );
}

/* ───────── 영상이 하나도 없을 때 ───────── */

const INSIDE = [['script', 'doc', '대본', `${EXAMPLE.length}문장과 문장마다 연결된 근거`], ['scenes', 'photo', '자료', `장면 ${EXAMPLE.length}개에 쓴 사진, 지도, 영상 클립`], ['edit', 'frame', '편집', '자막과 화면의 움직임']] as const;
/** 처음 온 사람이 무엇이 나오는지 먼저 본다. 예시는 모두가 함께 보는 것이라 고치려면 베낀다 */
function Example() {
  const [, go] = useLocation(), {copy, busy} = useCopyExample();
  return (
    <section className={css.hero} aria-label="예시 영상">
      <div className={css.show}>
        <Link href={tourPage('done')} className={css.screen} aria-label="예시 영상 열기"><img src={poster} alt="" className={css.picture} /><span className={cx(ui.tag, ui.tagDark)}>{clock(END)}</span></Link>
        <div className={css.frames} aria-hidden="true">{EXAMPLE.map((s) => <span key={s.from}><img src={s.picture} alt="" /></span>)}</div>
      </div>
      <div className={css.about}>
        <span className={ui.tag}>예시</span>
        <h1>우주로 간 샌드위치</h1>
        <p className={css.meta}>API 키를 넣지 않아도 모든 단계를 열어 볼 수 있습니다.</p>
        <ul className={css.inside}>{INSIDE.map(([page, icon, name, text]) => <li key={page}><Link href={tourPage(page)}><Icon name={icon} /><span><b>{name}</b><span className={ui.s}>{text}</span></span><Icon name="cr" /></Link></li>)}</ul>
        <div className={css.acts}><Button look="primary" size="large" icon="play" onClick={() => go(tourPage('done'))}>영상 보기</Button><Button size="large" icon="copy" disabled={busy} onClick={() => void copy()}>{busy ? '복사하는 중' : '내 영상으로 복사'}</Button></div>
      </div>
    </section>
  );
}

function First({example}: {example: boolean}) {
  const plan = usePlan().data, percent = (kind: string) => plan?.limits?.find((l) => l.kind === kind)?.percent;
  const session = percent('session'), week = percent('weekly_all');
  const ai = useSettings().data?.settings.ai, all = useTemplates().data, template = all?.templates.find((x) => x.id === all.used);
  const used = session === undefined || week === undefined ? '설정에서 확인할 수 있습니다' : `현재 5시간 ${Math.round(session)}%, 이번 주 ${Math.round(week)}%`;
  return (
    <div className={css.two}>
      <div className={css.first}>
        {example ? <><Example /><h2 className={css.own}>내 영상 만들기</h2></> : <h1>첫 영상의 주제를 입력해 주세요</h1>}
        <p>실제 사진과 영상을 찾아 해설을 얹습니다. 자료 조사부터 대본, 더빙, 편집까지 AI와 프로그램이 먼저 채웁니다. 마음에 들지 않는 부분만 고치면 됩니다.</p>
        <NeedAi /><NewVideo big />
        {!example && <ol className={css.how}>
          <li><Icon name="search" /><b>1. 주제</b><span className={ui.s}>자료를 조사하고 방향과 구성을 정합니다</span></li>
          <li><Icon name="doc" /><b>2. 대본</b><span className={ui.s}>대사를 쓰고 사실을 확인한 뒤 더빙합니다</span></li>
          <li><Icon name="photo" /><b>3. 자료</b><span className={ui.s}>장면마다 사진과 영상을 넣습니다</span></li>
          <li><Icon name="frame" /><b>4. 편집</b><span className={ui.s}>자막, 움직임, 색감을 보면서 정합니다</span></li>
          <li><Icon name="film" /><b>5. 완성</b><span className={ui.s}>영상 파일을 만들어 다운로드합니다</span></li>
        </ol>}
      </div>
      <aside className={css.pane}>
        <h2>기본 설정</h2>
        <div>
          <div className={css.sample}>{template && <Sample look={template.look} images={templateImages(template.id)} caption="로켓은 그 빵까지 싣고 떠올랐습니다." />}</div>
          <Link href="/template" className={css.default}><Icon name="frame" /><span><b>영상 템플릿</b><span className={ui.s}>{template?.name}</span></span><Icon name="cr" /></Link>
          <div className={css.default}><Icon name="mic" /><span><b>목소리</b><span className={ui.s}>기본 AI 음성, 무료</span></span></div>
          <Link href="/settings" className={css.default}><Icon name="clock" /><span><b>{SITE || (ai && ai.main.maker !== 'claude') ? '글 AI' : 'Claude 사용량'}</b><span className={ui.s}>{ai && ai.main.maker !== 'claude' ? `${NAME[ai.main.maker]}, ${nameOf(ai.main)}` : SITE ? '정하지 않았습니다' : used}</span></span><Icon name="cr" /></Link>
        </div>
        <p className={ui.s}>지금 그대로 시작하고 나중에 바꿔도 됩니다</p>
      </aside>
    </div>
  );
}

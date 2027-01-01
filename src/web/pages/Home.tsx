import {useState, type FormEvent} from 'react';
import {Link, useLocation} from 'wouter';
import type {Format} from '../../schema.ts';
import {moneyText, NAME, nameOf, usesClaude} from '../../models.ts';
import {act, server, useHome, usePlan, useSettings, useTemplates, type Home as HomeData, type Video} from '../api.ts';
import {unsearchedText} from '../board.tsx';
import {Sample, templateImages} from '../film.tsx';
import {HomeFrame} from '../frame.tsx';
import {HERE, SITE} from '../site.ts';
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
        : empty ? <First /> : <Videos {...data} />}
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
  return <div style={{marginBottom: 16}}><Notice tone="ask" icon="warn" title="글을 쓸 AI를 먼저 골라 주세요">서버에서는 Claude 구독을 쓸 수 없습니다. <Link href="/settings#ai">설정의 글 AI</Link>에서 무료 Gemini나 다른 AI를 고르면 조사와 대본을 시작할 수 있습니다.</Notice></div>;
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

function Videos({videos, broken, lost}: HomeData) {
  const [show, setShow] = useState<'all' | 'ing' | 'done'>('all'), [look, setLook] = useState<'grid' | 'list'>('grid');
  const [help, setHelp] = useState(false), [managed, setManaged] = useState<Video | null>(null), create = useCreate();
  const [latest, ...rest] = videos;
  const others = rest.filter((v) => show === 'all' || (show === 'done') === (v.status === 'done'));
  const lostHere = show === 'all' ? lost : [], brokenHere = show === 'all' ? broken : [];
  return (
    <div className={css.page}>
      <NeedAi /><NewVideo />
      {latest && <Latest video={latest} onManage={() => setManaged(latest)} />}
      <div className={css.heading}>
        <h2>다른 영상</h2><span className={ui.gap} />
        <Segmented label="진행 상태" value={show} onChange={setShow} options={[{value: 'all', text: '전체'}, {value: 'ing', text: '제작 중'}, {value: 'done', text: '완성'}]} />
        <Segmented label="보는 방법" value={look} onChange={setLook} options={[{value: 'grid', text: '그리드', icon: 'grid'}, {value: 'list', text: '목록', icon: 'list'}]} />
      </div>
      <p className={css.from}><Icon name="fold" />{SITE ? '서버에 저장된 영상입니다.' : '이 PC의 프로젝트 폴더에서 불러온 목록입니다.'} <button type="button" className={ui.link} onClick={() => setHelp(true)}>어떻게 저장되나요?</button></p>
      {look === 'list' && others.length > 0 && (
        <table className={css.list}>
          <thead><tr><th>제목</th><th>형식</th><th>길이</th><th>진행 상태</th><th>사용 금액</th><th>수정한 날</th><th /></tr></thead>
          <tbody>{others.map((v) => (
            <tr key={v.id}><td><Link href={pageOf(v)}>{v.title}</Link></td><td>{formatName[v.format]}{v.from !== null && <><br /><span className={ui.s}>“{v.from}”에서 만든 쇼츠</span></>}</td><td>약 {clock(v.seconds)}</td><td>{v.stage}{v.asks > 0 && <><br /><AsksLink video={v} /></>}</td><td>{moneyText(v.spent)}</td><td>{dayText(v.updated)}</td><td><IconButton icon="more" label={`${v.title} 관리`} onClick={() => setManaged(v)} /></td></tr>
          ))}</tbody>
        </table>
      )}
      {look === 'list' && !others.length && <p className={cx(ui.s, css.none)}>{show === 'done' ? '완성한 영상이 아직 없습니다.' : '다른 영상이 없습니다.'}</p>}
      <div className={css.grid}>
        {look === 'grid' && others.map((v) => (
          <div key={v.id} className={css.card}>
            <Link href={pageOf(v)} className={css.open}>
              <span className={css.thumb}>{v.thumb ? <Picture video={v} /> : <Icon name={v.format === 'long' ? 'land' : 'port'} size={26} />}<span className={cx(ui.tag, ui.tagDark)}>{clock(v.seconds)}</span></span>
              <b>{v.title}</b><span className={css.line}>{v.status === 'stopped' ? '멈춤' : v.stage}, {dayText(v.updated)}, {moneyText(v.spent)}</span>{v.from !== null && <span className={css.line}>“{v.from}”에서 만든 쇼츠</span>}
            </Link>
            {v.asks > 0 && <AsksLink video={v} />}
            <IconButton icon="more" label={`${v.title} 관리`} className={css.menu} onClick={() => setManaged(v)} />
          </div>
        ))}
        {lostHere.map((v) => (
          <div key={v.id} className={cx(css.card, css.lost)}>
            <div className={cx(css.thumb, css.missing)}><Icon name="fold" size={26} /></div>
            <b>{v.title}</b><span className={cx(css.line, css.bad)}>프로젝트 폴더를 찾을 수 없습니다</span>
            <div className={css.small}>
              {!SITE && <Button size="small" icon="search" onClick={() => { void act(server.open.$post()); toast('폴더를 옮겼다면 이 안으로 되돌려 주세요. 되돌리면 목록에 다시 나옵니다'); }}>폴더 찾기</Button>}
              <Button size="small" onClick={() => void act(server.library[':p'].$delete({param: {p: v.id}}))}>목록에서 제거</Button>
            </div>
          </div>
        ))}
        {brokenHere.map((v) => (
          <div key={v.id} className={cx(css.card, css.lost)}>
            <div className={cx(css.thumb, css.missing)}><Icon name="warn" size={26} /></div>
            <b>{v.id}</b><span className={cx(css.line, css.bad)} title={v.message}>{v.message}</span>
            {!SITE && <div className={css.small}><Button size="small" icon="fold" onClick={() => void act(server.projects[':p'].open.$post({param: {p: v.id}}))}>폴더 열기</Button></div>}
          </div>
        ))}
        {look === 'grid' && <div><button type="button" className={css.new} onClick={() => void create('', 'long')}><Icon name="plus" /><b>새 영상</b></button></div>}
      </div>
      {help && <SaveHelp video={latest} onClose={() => setHelp(false)} />}
      {managed && <Manage video={managed} onClose={() => setManaged(null)} />}
    </div>
  );
}

const AsksLink = ({video: v}: {video: Video}) => <Link href={`/p/${v.id}/ask`} className={cx(ui.link, css.asks)}>{unsearchedText(v.asks)}</Link>;
/** 첫 장면의 자료 */
const Picture = ({video: v}: {video: Video}) => <img src={`/api/media/${v.id}/thumb/${v.thumb}`} alt="" className={cx(css.picture, v.format !== 'long' && css.tall)} />;

function Latest({video: v, onManage}: {video: Video; onManage: () => void}) {
  const [, go] = useLocation();
  return (
    <section className={css.latest} aria-label="최근에 작업한 영상">
      <Link href={pageOf(v)} className={css.screen} aria-label="최근에 작업한 영상 열기">{v.thumb ? <Picture video={v} /> : <><Icon name="film" size={34} /><span>자료를 넣으면 여기에 화면이 나옵니다</span></>}</Link>
      <div className={css.about}>
        <div className={ui.row} style={{gap: 8}}>
          <span className={cx(ui.tag, v.status === 'done' && ui.tagGood, v.status === 'stopped' && ui.tagBad)}>{v.status === 'stopped' && <Icon name="warn" />}{tagOf[v.status]}</span>
          <span className={ui.s}>약 {clock(v.seconds)}, {formatName[v.format]}, 사용 금액 {moneyText(v.spent)}</span>
        </div>
        <h1>{v.title}</h1>
        {v.from !== null && <p className={ui.s}>“{v.from}”에서 만든 쇼츠</p>}
        <p style={{marginTop: 4}}><b>{v.say[0]}</b><br /><span className={ui.m}>{v.say[1]}</span></p>
        {v.asks > 0 && <p style={{marginTop: 8}}><AsksLink video={v} /></p>}
        {v.status === 'stopped' && v.progress && <div className={css.progress}><span><i style={{width: `${(v.progress.done / v.progress.total) * 100}%`}} /></span><p className={ui.s} style={{marginTop: 6}}>{v.progress.total}개 중 {v.progress.done}개를 마쳤습니다</p></div>}
        <span className={ui.gap} />
        <div className={ui.row} style={{gap: 8, marginTop: 12}}>
          <Button look="primary" size="large" onClick={() => go(pageOf(v))}>이어서 작업하기</Button>
          <span className={ui.gap} /><IconButton icon="more" label={`${v.title} 관리`} onClick={onManage} />
        </div>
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
    if (await act(server.projects[':p'].trash.$post({param}))) toast('휴지통으로 옮겼습니다', () => void act(server.trash[':p'].restore.$post({param})));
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
      <p className={ui.s} style={{marginTop: 12}}>휴지통으로 옮긴 영상은 설정의 저장에서 복원할 수 있습니다.</p>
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

function First() {
  const plan = usePlan().data, percent = (kind: string) => plan?.limits?.find((l) => l.kind === kind)?.percent;
  const session = percent('session'), week = percent('weekly_all');
  const ai = useSettings().data?.settings.ai, all = useTemplates().data, template = all?.templates.find((x) => x.id === all.used);
  const used = session === undefined || week === undefined ? '설정에서 확인할 수 있습니다' : `현재 5시간 ${Math.round(session)}%, 이번 주 ${Math.round(week)}%`;
  return (
    <div className={css.two}>
      <div className={css.first}>
        <h1>첫 영상의 주제를 입력해 주세요</h1>
        <p>실제 사진과 영상을 찾아 해설을 얹습니다. 자료 조사부터 대본, 더빙, 편집까지 AI와 프로그램이 먼저 채웁니다. 마음에 들지 않는 부분만 고치면 됩니다.</p>
        <NeedAi /><NewVideo big />
        <ol className={css.how}>
          <li><Icon name="search" /><b>1. 주제</b><span className={ui.s}>자료를 조사하고 방향과 구성을 정합니다</span></li>
          <li><Icon name="doc" /><b>2. 대본</b><span className={ui.s}>대사를 쓰고 사실을 확인한 뒤 더빙합니다</span></li>
          <li><Icon name="photo" /><b>3. 자료</b><span className={ui.s}>장면마다 사진과 영상을 넣습니다</span></li>
          <li><Icon name="frame" /><b>4. 편집</b><span className={ui.s}>자막, 움직임, 색감을 보면서 정합니다</span></li>
          <li><Icon name="film" /><b>5. 완성</b><span className={ui.s}>영상 파일을 만들어 다운로드합니다</span></li>
        </ol>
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

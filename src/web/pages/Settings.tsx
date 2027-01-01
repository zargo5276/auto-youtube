import {useEffect, useRef, useState, type FormEvent} from 'react';
import {act, client, server, usePlan, useSettings, useUsage} from '../api.ts';
import {moneyText, NAME, usesClaude} from '../../models.ts';
import {HomeFrame} from '../frame.tsx';
import type {Field} from '../../brief.ts';
import {FieldChips} from '../parts.tsx';
import {Button, comma, cx, Dialog, Icon, IconButton, Notice, Segmented, sizeText, Spinner, timeText, toast, tokens, ui} from '../ui.tsx';
import {Ai, Keys} from './Ai.tsx';
import css from './Settings.module.css';
import {leave} from '../login.tsx';
import {HERE, SITE} from '../site.ts';
import {PlanMeters} from './PlanMeters.tsx';

const SECTIONS = [['ai', '글 AI', 'doc'], ['keys', 'API 키', 'lock'], ['claude', 'Claude 구독', 'clock'], ['usage', '사용량과 도구', 'list'], ['interests', '관심 분야', 'flag'], ['save', '저장', 'fold'], ...(SITE ? [['login', '로그인', 'lock'] as const] : [])] as const;
const showSection = (id: string) => document.getElementById(id)?.scrollIntoView({block: 'start'});

export function Settings() {
  // 다른 화면에서 #save처럼 자리를 정해 들어온 경우. 아래 내용이 채워진 뒤에 옮긴다
  const ready = useSettings().isSuccess;
  useEffect(() => { if (ready && location.hash) showSection(location.hash.slice(1)); }, [ready]);
  return (
    <HomeFrame title="설정">
      <div className={css.page}>
        <nav className={css.side} aria-label="설정 항목">{SECTIONS.map(([id, name, icon]) => <button key={id} type="button" onClick={() => showSection(id)}><Icon name={icon} />{name}</button>)}</nav>
        <div className={css.work}><div className={css.body}><Ai /><Keys /><Claude /><Usage /><Interests /><Saving />{SITE && <SignedIn />}</div></div>
      </div>
    </HomeFrame>
  );
}

/* ───────── Claude 구독 ───────── */

/** 설정을 다시 열 때마다 묻지 않고, 읽은 지 이만큼 지났을 때만 다시 읽는다. 잦으면 조회가 막힐 수 있다 */
const FRESH = 10 * 60_000;

function Claude() {
  const {data: plan, isSuccess} = usePlan(), {data: setup} = useSettings(), needed = !setup || usesClaude(setup.settings.ai), [reading, setReading] = useState(false), asked = useRef(false);
  const refresh = async () => {
    setReading(true);
    const read = await act(server.usage.refresh.$post());
    if (read) client.setQueryData(['plan'], read.plan);
    setReading(false);
    return read?.plan;
  };
  useEffect(() => {
    if (!isSuccess || asked.current) return;
    asked.current = true;
    if (!plan || Date.now() - Date.parse(plan.at) > FRESH) void refresh();
  }, [isSuccess, plan]);
  const press = async () => {
    const next = await refresh();
    if (next) toast(next.limits ? '사용량을 새로 불러왔습니다' : '이번에도 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  };
  return (
    <section id="claude">
      <div className={ui.row}><h2>Claude 구독 사용량</h2><span className={ui.gap} />
        <span className={ui.s}>{plan && (plan.limits ? `${timeText(plan.at)} 기준` : '확인하지 못함')}</span>
        <Button size="small" icon="redo" disabled={reading} onClick={press}>새로고침</Button></div>
      {plan ? <PlanMeters plan={plan} needed={needed} /> : <p className={css.checking}>{reading && <><Spinner />Claude에서 사용량을 확인하고 있습니다</>}</p>}
      {plan?.extra && <div style={{marginTop: 8}}><Notice tone="ask" icon="warn" title="Claude의 추가 사용이 켜져 있습니다">구독 사용량이 다 차도 멈추지 않고 추가 요금이 나갈 수 있습니다. Claude의 설정에 있는 “사용량”에서 끌 수 있습니다.</Notice></div>}
      <p className={css.note}>Claude 앱과 Claude Code에서 쓴 양이 모두 포함된 계정 전체의 값입니다. 다 차면 초기화될 때까지 Claude 구독을 쓰는 작업이 멈춥니다.</p>
    </section>
  );
}

/* ───────── 사용량과 도구 ───────── */

const shift = (month: string, by: number) => {
  const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function Usage() {
  const [month, setMonth] = useState<string>(), [by, setBy] = useState<'tool' | 'video'>('tool');
  const {data, error} = useUsage(month), {data: setup} = useSettings(), plan = usePlan().data;
  if (!data) return <section id="usage">{error && <Notice tone="bad" icon="warn" title="사용량을 불러오지 못했습니다">{error.message}</Notice>}</section>;
  const {claude} = data, name = `${data.month.slice(0, 4) === data.now.slice(0, 4) ? '' : `${data.month.slice(0, 4)}년 `}${Number(data.month.slice(5))}월`;
  const needed = !setup || usesClaude(setup.settings.ai), login = !plan ? '확인 전' : !needed && plan.login !== 'ok' ? '사용하지 않음' : {ok: '연결됨', missing: 'Claude Code 없음', signed_out: '로그인 필요', not_plan: '구독 연결 필요'}[plan.login];
  return (
    <section id="usage">
      <div className={ui.row}>
        <IconButton icon="cl" label="이전 달" disabled={!data.first || data.month <= data.first} onClick={() => setMonth(shift(data.month, -1))} />
        <h2>{name}에 이 사이트에서 사용한 양</h2>
        {data.month < data.now && <IconButton icon="cr" label="다음 달" onClick={() => setMonth(shift(data.month, 1))} />}
        <span className={ui.gap} />
        <Segmented label="사용량 나누기" value={by} onChange={setBy} options={[{value: 'tool', text: '기능별'}, {value: 'video', text: '영상별'}]} />
      </div>
      {by === 'tool' ? (
        <table className={css.table}>
          <thead><tr><th>하는 일</th><th>도구</th><th>실행 위치</th><th>사용량</th><th>비용</th><th>상태</th><th /></tr></thead>
          <tbody>
            <tr><td><b>기획, 대본, 자료 고르기, 검토</b></td><td>Claude</td><td>인터넷</td><td>호출 {comma(claude.calls)}회<small>{tokens(claude.tokens)}</small></td><td>구독에 포함</td><td className={cx(needed && plan && plan.login !== 'ok' && css.bad)}>{login}</td><td /></tr>
            {data.others.map((x) => <tr key={x.maker}><td><b>기획, 대본, 자료 고르기, 검토</b></td><td>{NAME[x.maker]}</td><td>인터넷</td><td>호출 {comma(x.calls)}회<small>{tokens(x.tokens)}</small></td><td>{x.maker === 'gemini' ? '무료' : moneyText(x)}</td><td /><td /></tr>)}
            {data.speakers.map((x) => <tr key={x.maker}><td><b>내 목소리 더빙</b></td><td>{NAME[x.maker]}</td><td>인터넷</td><td>음성 {comma(x.calls)}개<small>{comma(x.chars)}자</small></td><td>{moneyText(x)}</td><td /><td /></tr>)}
            {data.web > 0 && <tr><td><b>웹 검색</b></td><td>Tavily</td><td>인터넷</td><td>검색 {comma(data.web)}회</td><td>무료 횟수에 포함</td><td /><td /></tr>}
            <tr><td><b>자료 검색</b></td><td>Pixabay, 위키미디어, NASA</td><td>인터넷</td><td>검색 {comma(data.searches)}회</td><td>0원</td>
              <td className={cx(setup && !setup.pixabay && css.bad)}>{setup && (setup.pixabay ? 'API 키 저장됨' : 'Pixabay API 키 없음')}</td>
              <td>{setup && !setup.pixabay && <Button size="small" onClick={() => showSection('keys')}>API 키로 이동</Button>}</td></tr>
            <tr><td><b>기본 더빙</b></td><td>Supertonic 3</td><td>{HERE}</td><td>음성 {comma(data.voices)}개</td><td>0원</td><td className={cx(setup && !setup.voice && css.bad)}>{setup && (setup.voice ? '사용 가능' : '음성 모델 없음')}</td><td /></tr>
            <tr className={css.here}><td><b>편집, 미리보기, 영상 만들기</b></td><td>Remotion</td><td>{HERE}</td><td>영상 {comma(data.films)}편</td><td>0원</td><td>사용 가능</td><td /></tr>
          </tbody>
        </table>
      ) : data.videos.length === 0 ? <p className={css.checking}>{name}에는 사용 기록이 없습니다.</p> : (
        <table className={cx(css.table, css.plain)}>
          <thead><tr><th>영상</th><th>글 AI</th><th>자료 검색</th><th>더빙, 영상 만들기</th><th>비용</th></tr></thead>
          <tbody>{data.videos.map((v) => <tr key={v.id}><td><b>{v.title}</b></td><td>{(v.claude.calls > 0 || !v.others.length) && <>Claude 구독 {comma(v.claude.calls)}회<small>{tokens(v.claude.tokens)}</small></>}{v.others.map((x) => <span key={x.maker} className={css.each}>{NAME[x.maker]} {comma(x.calls)}회<small>{tokens(x.tokens)}</small></span>)}</td><td>{comma(v.searches + v.web)}회</td><td>{HERE}, 0원{v.speakers.map((x) => <span key={x.maker} className={css.each}>{NAME[x.maker]} {comma(x.chars)}자</span>)}</td><td>{moneyText(v)}</td></tr>)}</tbody>
        </table>
      )}
      <p className={css.total}><b>{name} 사용 금액</b><b>{moneyText(data)}</b></p>
      <p className={ui.s}>{data.usd || data.unknown ? '받은 토큰 수나 읽은 글자 수에 가격표를 곱한 값입니다. 실제 청구 금액은 그 회사 사이트에서 확인해 주세요. 중간에 끊긴 호출은 금액을 알 수 없습니다.' : '쓸 때마다 돈이 나가는 도구는 사용하지 않았습니다.'} Claude 구독료는 포함하지 않습니다.</p>
      <details className={css.calls}>
        <summary>Claude 호출 내역</summary>
        <table><tbody>{data.roles.map((r) => (
          <tr key={r.role}><th>{r.role === '자료' ? '자료 고르기' : r.role}</th><td>{comma(r.calls)}회</td><td>{tokens(r.tokens)}</td><td className={ui.s}>입력 {comma(r.input)}, 출력 {comma(r.output)}, 캐시 {comma(r.cache_read + r.cache_write)}</td></tr>
        ))}</tbody></table>
        {claude.uncounted > 0 && <p>집계되지 않은 호출 {comma(claude.uncounted)}회 <span className={ui.s}>중간에 끊겨 토큰을 받지 못한 호출입니다.</span></p>}
        {claude.est_usd > 0 && <p className={ui.s}>API 요금으로 계산하면 약 {claude.est_usd.toFixed(2)}달러입니다. 참고용이며 구독에서는 청구되지 않습니다.</p>}
        <p className={ui.s}>토큰은 Claude가 읽고 쓴 글의 양입니다. 이 사이트가 구독의 몇 %를 썼는지는 따로 알 수 없습니다.</p>
      </details>
      <p style={{marginTop: 14}}><b>글 AI는 무엇을 보여 줄지 정하고, Remotion은 정한 대로 영상을 만듭니다.</b> 자막, 움직임, 전환, 영상 파일 만들기는 {HERE}에서 하므로 AI 사용량과 비용이 들지 않습니다.</p>
      <p className={ui.s} style={{marginTop: 4}}>Remotion은 영상을 만들 때 IP 주소와 성공 여부 등을 Remotion 회사로 보냅니다.</p>
    </section>
  );
}

/* ───────── 관심 분야 ───────── */

function Interests() {
  const {data} = useSettings();
  const change = async (interests: Field[]) => { const saved = await act(server.settings.$patch({json: {interests}})); if (saved) client.setQueryData<typeof data>(['settings'], (old) => old && {...old, settings: saved.settings}); };
  return (
    <section id="interests">
      <h2>관심 분야</h2>
      <p style={{marginBottom: 10}}>주제를 적지 않고 추천받을 때 이 분야에서 먼저 고릅니다. 고르지 않으면 여러 분야에서 추천합니다.</p>
      {data && <FieldChips picked={data.settings.interests} onChange={change} />}
    </section>
  );
}

/* ───────── 저장 ───────── */

function Saving() {
  const {data, error} = useSettings();
  const restore = async (p: string) => { if (await act(server.trash[':p'].restore.$post({param: {p}}))) toast('복원했습니다. 내 영상에서 볼 수 있습니다'); };
  return (
    <section id="save">
      <h2>저장</h2>
      <p>{SITE ? '영상을 만들 때마다 서버에 프로젝트 폴더가 하나씩 생깁니다. 대본, 선택한 자료, 더빙, 완성 영상이 모두 그 안에 있고, 로그인한 사람만 볼 수 있습니다.' : '영상을 만들 때마다 이 PC에 프로젝트 폴더가 하나씩 생깁니다. 대본, 선택한 자료, 더빙, 완성 영상이 모두 그 안에 있고, “내 영상”은 이 폴더들을 읽어 보여 줍니다. PC에 있는 다른 동영상을 찾아보거나 인터넷에 올리지 않습니다.'}</p>
      {error && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title="저장 정보를 불러오지 못했습니다">{error.message}</Notice></div>}
      {data && (
        <dl className={css.save}>
          {!SITE && <><dt>저장 위치</dt><dd><code>{data.storage.folder}</code> <Button size="small" icon="fold" onClick={() => void act(server.open.$post())}>폴더 열기</Button></dd></>}
          <dt>용량</dt><dd>영상 {comma(data.storage.videos)}편, {sizeText(data.storage.bytes)}</dd>
          <dt>백업</dt><dd>{SITE ? <><Button size="small" icon="down" onClick={() => location.assign('/api/backup.tar')}>백업 파일 다운로드</Button><small className={ui.s} style={{display: 'block', marginTop: 4}}>영상, 설정, 사용량을 파일 하나로 받습니다. API 키는 들어가지 않습니다. 여러 편이면 몇 GB가 될 수 있습니다.</small></> : <>지금은 <code>data</code> 폴더를 통째로 복사해 주세요. 백업 파일 만들기와 가져오기는 나중에 추가합니다.</>}</dd>
          <dt>휴지통</dt><dd>{data.storage.trash.length === 0 ? '비어 있음' : data.storage.trash.map((t) => <p key={t.id}><span>{t.title}</span><Button size="small" onClick={() => void restore(t.id)}>복원</Button></p>)}</dd>
        </dl>
      )}
    </section>
  );
}

/* ───────── 로그인 (서버 모드) ───────── */

function SignedIn() {
  const [all, setAll] = useState(false), go = async (everywhere: boolean) => { const why = await leave(everywhere); if (why) toast(`${why.message}. ${why.next}`); };
  return (
    <section id="login">
      <h2>로그인</h2>
      <p>함께 쓰는 PC에서는 다 쓴 뒤 로그아웃해 주세요. 진행 중인 작업은 로그아웃해도 서버에서 계속됩니다.</p>
      <div className={ui.row} style={{gap: 8, marginTop: 12}}><Button onClick={() => void go(false)}>로그아웃</Button><Button onClick={() => setAll(true)}>모든 기기에서 로그아웃</Button></div>
      {all && <Dialog title="모든 기기에서 로그아웃할까요?" width={420} onClose={() => setAll(false)} foot={<><Button onClick={() => setAll(false)}>취소</Button><span className={ui.gap} /><Button look="primary" onClick={() => void go(true)}>모두 로그아웃</Button></>}><p>지금 이 기기도 로그아웃됩니다. 다시 쓰려면 비밀번호가 필요합니다.</p></Dialog>}
    </section>
  );
}

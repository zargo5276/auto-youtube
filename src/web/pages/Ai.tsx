import {useState, type FormEvent, type ReactNode} from 'react';
import {choiceFor, costOf, EPISODE, FREE_AI, isLight, isPaid, KEY_GROUPS, MAKERS, MODELS, NAME, nameOf, usdText, type Ai as AiSet, type Choice, type KeyName, type Maker} from '../../models.ts';
import {act, ApiError, client, read, server, useSettings, type SettingsData} from '../api.ts';
import {part, Radio} from '../parts.tsx';
import {HERE, SITE} from '../site.ts';
import {Button, cx, Dialog, Icon, Notice, Spinner, toast, ui} from '../ui.tsx';
import css from './Settings.module.css';

/** 글을 쓰고 고르는 AI를 고르고, 회사마다 API 키를 넣는다 (docs/30 6-4) */

const ROLES = [['main', '조사, 세부 정하기, 대본, 자료 고르기, 검토, AI 편집 요청'], ['light', '주제 추천, 문장 수정, 요청 정리, 설명 글']] as const;
type Role = (typeof ROLES)[number][0];
/** 키를 받는 곳과 쓰는 일 */
const ABOUT: Record<KeyName, {use: string; site?: string}> = {
  gemini: {use: '무료로 글을 쓸 때', site: 'https://aistudio.google.com/apikey'}, tavily: {use: SITE ? '웹 검색, 매달 1,000번 무료' : 'Claude가 아닌 AI의 웹 검색, 매달 1,000번 무료', site: 'https://app.tavily.com/home'},
  gemini_paid: {use: '글, AI 이미지와 영상 클립, 쓴 만큼 결제', site: 'https://aistudio.google.com/apikey'}, openai: {use: 'OpenAI에서 발급, 쓴 만큼 결제', site: 'https://platform.openai.com/api-keys'},
  anthropic: {use: 'Anthropic에서 발급, 구독과 별도로 쓴 만큼 결제', site: 'https://platform.claude.com/settings/keys'}, custom: {use: SITE ? 'OpenRouter 등' : 'OpenRouter, 이 PC의 AI 프로그램 등'},
  qwen: {use: '내 목소리 더빙, 읽은 만큼 결제', site: 'https://modelstudio.console.alibabacloud.com/'}, elevenlabs: {use: '내 목소리 더빙, 유료 요금제 필요', site: 'https://elevenlabs.io/app/settings/api-keys'},
};
const reload = () => client.invalidateQueries({queryKey: ['settings']});
const KEY_SHAPE = /^[A-Za-z0-9._\-:=+/~]{8,400}$/;

/** 1분 영상 한 편에 드는 돈 */
function episode(ai: AiSet, role: Role, choice: Choice) {
  if (choice.maker === 'claude') return '구독에 포함';
  if (!isPaid(choice, ai.custom)) return choice.maker === 'gemini' ? '무료' : '0달러';
  const [cost] = costOf({...ai, main: choice, light: choice}, EPISODE.filter((x) => isLight(x.task) === (role === 'light')));
  return !cost || cost.usd === null ? '가격 모름' : `${cost.usd < 0.01 ? '' : '약 '}${usdText(cost.usd)}`;
}

export function Ai() {
  const {data} = useSettings(), [open, setOpen] = useState<Role | 'free' | null>(() => (/* 첫 영상까지의 안내에서 “연결하기”를 누르고 온 길 */ location.hash === '#connect' ? 'free' : null));
  if (!data) return <section id="ai" />;
  const {settings: {ai}, ai: {keys, plan}} = data, /** 서버에는 Claude 구독이 없어, 처음 값 그대로면 아직 고르지 않은 것이다 */ none = (c: Choice) => c.maker === 'claude' && !plan, used = ROLES.map(([role]) => ai[role]), free = used.every((c) => c.maker === 'gemini');
  const lost = [...new Set([...used.filter((c) => c.maker !== 'claude' && c.maker !== 'custom' && !keys[c.maker]).map((c) => c.maker as KeyName), ...(ai.main.maker !== 'claude' && !keys.tavily ? ['tavily' as const] : [])])];
  return (
    <section id="ai">
      <div className={ui.row}><h2>글 AI</h2><span className={ui.gap} />{!free && <Button size="small" onClick={() => setOpen('free')}>무료로 사용하기</Button>}</div>
      {lost.map((k) => <div key={k} style={{marginTop: 10}}><Notice tone="bad" icon="warn" title={`${NAME[k]} API 키가 없습니다`}>아래 “API 키”에서 키를 입력하거나 다른 AI를 골라 주세요. 그 전에는 이 AI를 쓰는 작업을 시작할 수 없습니다.</Notice></div>)}
      <table className={cx(css.table, css.stack)} style={{marginTop: 8}}>
        <thead><tr><th>하는 일</th><th>AI</th><th>1분 영상 한 편</th><th /></tr></thead>
        <tbody>
          {ROLES.map(([role, name]) => <tr key={role}><td><b>{name}</b></td>{none(ai[role]) ? <><td data-name="AI">아직 고르지 않음</td><td /></> : <><td data-name="AI">{nameOf(ai[role])}<small>{NAME[ai[role].maker]}</small></td><td data-name="1분 영상">{episode(ai, role, ai[role])}</td></>}<td><Button size="small" aria-label={`${name} AI 변경`} onClick={() => setOpen(role)}>변경</Button></td></tr>)}
          <tr><td><b>웹 검색</b></td><td data-name="도구">{none(ai.main) ? '아직 고르지 않음' : ai.main.maker === 'claude' ? 'Claude가 직접 검색' : 'Tavily'}</td><td data-name={none(ai.main) ? undefined : '1분 영상'}>{none(ai.main) ? '' : ai.main.maker === 'claude' ? '구독에 포함' : '무료 횟수 약 26회'}</td><td className={ui.s}>위의 AI에 따라 정해짐</td></tr>
        </tbody>
      </table>
      <p className={css.note}>{used.some(none) ? '무료로 시작하려면 “무료로 사용하기”를 눌러 주세요.' : used.some((c) => isPaid(c, ai.custom)) ? '비용이 드는 작업은 시작할 때마다 예상 금액을 먼저 보여 드립니다.' : '지금 고른 AI는 쓸 때마다 나가는 돈이 없습니다.'} 한도에 걸려도 다른 AI로 저절로 바뀌지 않습니다.</p>
      {open === 'free' && <Free data={data} onClose={() => setOpen(null)} />}
      {(open === 'main' || open === 'light') && <Pick role={open} data={data} onClose={() => setOpen(null)} />}
    </section>
  );
}

/* ───────── 키 ───────── */

export function Keys() {
  const {data} = useSettings();
  return data ? <KeyTables data={data} /> : <section id="keys" />;
}

function KeyTables({data: {settings: {ai}, ai: {keys}, pixabay}}: {data: SettingsData}) {
  const [open, setOpen] = useState<KeyName | 'pixabay' | null>(null), [leaving, setLeaving] = useState<KeyName | null>(null), [asking, setAsking] = useState<KeyName | null>(null);
  const check = async (name: KeyName) => {
    setAsking(name);
    const seen = await act(server.settings.keys[':name'].check.$post({param: {name}}));
    setAsking(null);
    if (seen) toast(seen.verified ? `${NAME[name]} API 키를 사용할 수 있습니다` : '연결했지만 키가 맞는지는 확인하지 못했습니다');
  };
  const remove = async (name: KeyName) => { if (await act(server.settings.keys[':name'].$delete({param: {name}}))) { await reload(); toast(`${NAME[name]} API 키를 삭제했습니다`); } setLeaving(null); };
  return (
    <section id="keys">
      <h2>API 키</h2>
      <p className={css.note} style={{marginTop: 4}}>쓰려는 것만 넣으면 됩니다. AI는 키를 저장한 뒤 위의 “글 AI”에서 골라야 바뀝니다.</p>
      {KEY_GROUPS.map((g) => <div key={g.title} role="group" aria-label={g.title}><h3 className={css.sub}>{g.title} <span className={css.get}>{g.about}</span></h3><table className={cx(css.table, css.keys)}>
        <tbody>{g.keys.map((k) => {
          const has = k === 'custom' ? ai.custom !== null : keys[k] !== null, tail = keys[k]?.tail, used = k === 'tavily' ? ai.main.maker !== 'claude' : [ai.main.maker, ai.light.maker].includes(k as Maker);
          return (
            <tr key={k}><td><b>{NAME[k]}</b><small>{ABOUT[k].use}</small></td>
              <td>{!has ? '없음' : k === 'custom' ? <>{ai.custom!.model}<small>{new URL(ai.custom!.url).host}{keys.custom ? '' : ', 키 없음'}</small></> : <>저장됨{tail && <small>끝 4자 {tail}</small>}</>}</td>
              <td>{asking === k ? <Spinner /> : has && <Button look="ghost" size="small" aria-label={`${NAME[k]} 연결 확인`} disabled={asking !== null} onClick={() => check(k)}>연결 확인</Button>}
                <Button size="small" aria-label={`${NAME[k]} 키 ${has ? '변경' : '입력'}`} onClick={() => setOpen(k)}>{has ? '변경' : '입력'}</Button>
                {has && <Button look="ghost" size="small" aria-label={`${NAME[k]} 키 삭제`} disabled={k === 'custom' && used} title={k === 'custom' && used ? '지금 쓰고 있습니다. 다른 AI를 먼저 골라 주세요' : undefined} onClick={() => setLeaving(k)}>삭제</Button>}</td></tr>
          );
        })}{g.keys.includes('tavily') && <tr><td><b>Pixabay</b><small>무료 사진과 영상 클립 검색, 무료</small></td><td>{pixabay ? '저장됨' : '없음'}</td><td><Button size="small" aria-label={`Pixabay 키 ${pixabay ? '변경' : '입력'}`} onClick={() => setOpen('pixabay')}>{pixabay ? '변경' : '입력'}</Button></td></tr>}</tbody>
      </table></div>)}
      <p className={css.note}>키는 {SITE ? '서버에 암호화해 저장하고 백업 파일에는 넣지 않습니다. 그 회사에만 보내고' : '이 PC의 .env 파일에만 저장하고 그 회사에만 보냅니다.'} 화면에는 끝 4자만 보입니다. 저장하기 전에 비용이 들지 않는 방법으로 키를 확인합니다.</p>
      {open === 'pixabay' && <PixabayDialog onClose={() => setOpen(null)} />}
      {open && open !== 'pixabay' && <Dialog title={open === 'custom' ? '직접 입력한 AI' : `${NAME[open]} API 키`} width={520} onClose={() => setOpen(null)}>{open === 'custom' ? <CustomForm onDone={() => setOpen(null)} /> : <KeyForm name={open} onDone={() => setOpen(null)} />}</Dialog>}
      {leaving && <Dialog title={`${NAME[leaving]} API 키를 삭제할까요?`} width={440} onClose={() => setLeaving(null)} foot={<><Button onClick={() => setLeaving(null)}>취소</Button><span className={ui.gap} /><Button look="warn" onClick={() => remove(leaving)}>삭제</Button></>}>
        <p>{HERE}에 저장한 키만 삭제합니다. 키 자체를 없애려면 그 회사 사이트에서 삭제해 주세요.{(leaving === 'tavily' ? ai.main.maker !== 'claude' : [ai.main.maker, ai.light.maker].includes(leaving as Maker)) && ' 지금 쓰고 있는 키라서, 삭제하면 다른 AI를 고를 때까지 작업을 시작할 수 없습니다.'}</p>
      </Dialog>}
    </section>
  );
}

function PixabayDialog({onClose}: {onClose: () => void}) {
  const [key, setKey] = useState(''), good = /^[A-Za-z0-9-]{10,80}$/.test(key.trim());
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!(await act(server.settings.pixabay.$put({json: {key}})))) return;
    void client.invalidateQueries({queryKey: ['settings']});
    toast('Pixabay API 키를 저장했습니다');
    onClose();
  };
  return (
    <Dialog title="Pixabay API 키" width={480} onClose={onClose}>
      <form onSubmit={save}>
        <p>무료 사진과 영상 클립을 찾을 때 사용합니다. <a href="https://pixabay.com/api/docs/" target="_blank" rel="noreferrer">Pixabay에 로그인한 뒤 이 페이지</a>에서 API 키를 복사해 주세요.</p>
        <label className={ui.label} htmlFor="key" style={{marginTop: 14}}>API 키</label>
        <input id="key" className={ui.input} type="password" autoComplete="off" spellCheck={false} autoFocus value={key} onChange={(e) => setKey(e.target.value)} />
        <p className={css.note}>{key && !good ? '영문, 숫자, 붙임표(-)로 된 10자 이상의 키를 넣어 주세요.' : SITE ? '서버에 암호화해 저장하고 화면에 다시 보여 주지 않습니다.' : '이 PC의 .env 파일에만 저장하고 화면에 다시 보여 주지 않습니다.'}</p>
        <div className={ui.row} style={{gap: 8, marginTop: 14}}><Button onClick={onClose}>취소</Button><span className={ui.gap} /><Button type="submit" look="primary" disabled={!good}>저장</Button></div>
      </form>
    </Dialog>
  );
}

/** 저장하지 못한 까닭은 고칠 때까지 입력 칸 아래에 남긴다 */
type Why = {message: string; next: string} | null;
const whyOf = (e: unknown): Why => { if (!(e instanceof ApiError)) throw e; return e; };
const Failed = ({why}: {why: Why}) => why && <div className={css.gap}><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>;

export function KeyForm({name, onDone}: {name: Exclude<KeyName, 'custom'>; onDone?: () => void}) {
  const [key, setKey] = useState(''), [busy, setBusy] = useState(false), [why, setWhy] = useState<Why>(null), good = KEY_SHAPE.test(key.trim()), {site} = ABOUT[name], id = `key-${name}`;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!good || busy) return;
    setBusy(true);
    setWhy(null);
    const seen = await read(server.settings.keys.$put({json: {name, key: key.trim()}})).catch((e: unknown) => void setWhy(whyOf(e)));
    setBusy(false);
    if (!seen) return;
    setKey('');
    await reload();
    toast(`${NAME[name]} API 키를 확인하고 저장했습니다`);
    onDone?.();
  };
  return (
    <form onSubmit={save}>
      <div className={ui.label}><label htmlFor={id}>{NAME[name]} API 키</label> <a href={site} target="_blank" rel="noreferrer" className={css.get}>키 받는 곳</a></div>
      <div className={ui.row} style={{gap: 8}}><input id={id} className={ui.input} type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setWhy(null); }} /><Button type="submit" look="primary" disabled={!good || busy}>{busy ? '확인 중' : '저장'}</Button></div>
      <Failed why={why} />
      <p className={css.note}>{key && !good ? '키를 다시 복사해 주세요. 빈칸이나 한글이 들어 있거나 너무 짧습니다.' : name === 'gemini' ? '결제를 연결하지 않은 Google 프로젝트의 키를 넣어 주세요. 결제를 연결한 프로젝트의 키를 넣으면 요금이 나갈 수 있고, 이 사이트는 그것을 알 수 없습니다.' : name === 'tavily' ? 'Tavily 사이트에서 쓴 만큼 내기(Pay-as-you-go)를 끈 계정의 키를 넣어 주세요. 켜 두면 매달 1,000번을 넘긴 뒤부터 요금이 나가고, 이 사이트는 그것을 막지 못합니다.' : name === 'qwen' ? '알리바바 클라우드 Model Studio에서 지역을 싱가포르로 고르고 만든 키를 넣어 주세요. 다른 지역의 키는 쓸 수 없습니다.' : name === 'elevenlabs' ? '키를 만들 때 음성 만들기(Text to Speech)와 목소리(Voices) 권한을 켜 주세요. 비용이 들지 않는 방법으로 확인한 뒤 저장합니다.' : '그 회사 사이트에서 사용 한도를 낮게 정한 키를 쓰세요. 비용이 들지 않는 방법으로 확인한 뒤 저장합니다.'}</p>
    </form>
  );
}

const num = (text: string) => (/^\d{1,4}(\.\d{1,4})?$/.test(text.trim()) ? Number(text) : null);
function CustomForm({onDone}: {onDone?: () => void}) {
  const {data} = useSettings(), old = data?.settings.ai.custom ?? null, [url, setUrl] = useState(old?.url ?? 'https://openrouter.ai/api/v1'), [model, setModel] = useState(old?.model ?? ''), [key, setKey] = useState(''), [input, setInput] = useState(old?.price ? String(old.price.input) : ''), [output, setOutput] = useState(old?.price ? String(old.price.output) : ''), [busy, setBusy] = useState(false), [why, setWhy] = useState<Why>(null);
  const origin = (text: string) => (URL.canParse(text) ? new URL(text).origin : null), moved = old !== null && data?.ai.keys.custom != null && origin(old.url) !== origin(url.trim()), blank = !input.trim() && !output.trim(), price = blank ? null : {input: num(input), output: num(output)}, priced = price === null || (price.input !== null && price.output !== null);
  const good = origin(url.trim()) !== null && /^[\w./:@-]{1,120}$/.test(model.trim()) && (!key || KEY_SHAPE.test(key.trim())) && priced;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!good || busy) return;
    setBusy(true);
    setWhy(null);
    const seen = await read(server.settings.custom.$put({json: {url: url.trim(), model: model.trim(), key: key.trim() || null, price: price as {input: number; output: number} | null}})).catch((e: unknown) => void setWhy(whyOf(e)));
    setBusy(false);
    if (!seen) return;
    await reload();
    toast(seen.verified ? '연결을 확인하고 저장했습니다' : '저장했습니다. 연결은 됐지만 키가 맞는지는 확인하지 못했습니다');
    onDone?.();
  };
  return (
    <form onSubmit={save} onChange={() => setWhy(null)} className={css.form}>
      <label htmlFor="c-url">주소</label><div><input id="c-url" className={ui.input} spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} /><p className={css.note}>OpenAI와 같은 방식으로 답하는 곳의 주소입니다. {data?.ai.local ? '인터넷의 https 주소와 이 PC의 주소(localhost)를 쓸 수 있습니다.' : '인터넷의 https 주소만 쓸 수 있습니다.'}</p></div>
      <label htmlFor="c-model">모델 이름</label><input id="c-model" className={ui.input} spellCheck={false} placeholder="그 회사 사이트에 적힌 이름 그대로" value={model} onChange={(e) => setModel(e.target.value)} />
      <label htmlFor="c-key">API 키</label><div><input id="c-key" className={ui.input} type="password" autoComplete="off" spellCheck={false} placeholder={data?.ai.keys.custom && !moved ? '비워 두면 저장된 키를 그대로 사용' : '필요 없는 곳이면 비워 두기'} value={key} onChange={(e) => setKey(e.target.value)} />{moved && !key && <p className={css.note}>다른 곳의 주소로 바꾸면 저장된 키는 삭제합니다. 새 키를 넣어 주세요.</p>}</div>
      <span id="c-price">100만 토큰당 가격</span><div><div className={ui.row} style={{gap: 8}}><input className={ui.input} aria-label="입력 가격(달러)" inputMode="decimal" placeholder="입력, 달러" value={input} onChange={(e) => setInput(e.target.value)} /><input className={ui.input} aria-label="출력 가격(달러)" inputMode="decimal" placeholder="출력, 달러" value={output} onChange={(e) => setOutput(e.target.value)} /></div><p className={css.note}>{priced ? '무료면 둘 다 0을 적어 주세요. 비워 두면 시작할 때마다 금액을 모른다고 알립니다.' : '입력과 출력을 모두 숫자로 적어 주세요.'}</p></div>
      {why && <><span /><Failed why={why} /></>}
      <span /><div className={ui.row}><span className={ui.gap} /><Button type="submit" look="primary" disabled={!good || busy}>{busy ? '확인 중' : '확인하고 저장'}</Button></div>
    </form>
  );
}

/* ───────── 고르기 ───────── */

const Warning = ({agreed, onAgree}: {agreed: boolean; onAgree: (yes: boolean) => void}) => (
  <div className={css.gap}>
    <Notice tone="ask" icon="warn" title="무료 Gemini에 보낸 글은 구글이 볼 수 있습니다">주제, 대본, 자료처럼 이 사이트가 보낸 내용이 구글의 제품 개선에 쓰일 수 있고 사람이 읽을 수도 있습니다. 개인 정보나 공개하면 안 되는 내용은 넣지 마세요.</Notice>
    <label className={part.checkbox}><input type="checkbox" checked={agreed} onChange={(e) => onAgree(e.target.checked)} /><span>내용을 확인했습니다</span></label>
  </div>
);
/** 고른 AI에 필요한 키가 없으면 그 자리에서 받는다 */
const Needs = ({names, keys}: {names: Exclude<KeyName, 'custom'>[]; keys: SettingsData['ai']['keys']}) => <>{names.filter((k) => !keys[k]).map((k) => <div key={k} className={css.gap}><KeyForm name={k} /></div>)}</>;

async function choose(next: Pick<AiSet, Role>, agreed: boolean, done: () => void) {
  if (!(await act(server.settings.ai.$put({json: {...next, agreed}})))) return;
  await reload();
  toast('글 AI를 바꿨습니다. 다음에 시작하는 작업부터 사용합니다');
  done();
}

const FREE_KEYS = [['gemini', 'Gemini 무료 키', '구글 AI Studio에서 만듭니다. 카드가 필요 없습니다.'], ['tavily', 'Tavily 무료 키', '웹에서 근거를 찾을 때 씁니다. 카드가 필요 없습니다.']] as const;
function Free({data: {settings: {ai}, ai: {keys, plan}}, onClose}: {data: SettingsData; onClose: () => void}) {
  const known = [ai.main.maker, ai.light.maker].includes('gemini'), [agreed, setAgreed] = useState(known), ready = agreed && keys.gemini && keys.tavily;
  return (
    <Dialog title="무료로 사용하기" width={560} onClose={onClose} foot={<><Button onClick={onClose}>취소</Button><span className={ui.gap} /><Button look="primary" disabled={!ready} onClick={() => choose(FREE_AI, agreed, onClose)}>이 구성으로 바꾸기</Button></>}>
      <p>글은 Gemini 무료가 쓰고, 웹 검색은 Tavily가 합니다. 두 곳 모두 무료 횟수 안에서만 쓰며, 하루 횟수가 차면 작업을 멈추고 알립니다.</p>
      {!known && <Warning agreed={agreed} onAgree={setAgreed} />}
      <ol className={css.connect}>{FREE_KEYS.map(([name, title, about], i) => <li key={name}><h3>{keys[name] && <Icon name="check" />}{i + 1} / {FREE_KEYS.length} {title}</h3>{keys[name] ? <p>저장됨{keys[name].tail && `, 끝 4자 ${keys[name].tail}`}</p> : <><p>{about}</p><KeyForm name={name} /></>}</li>)}</ol>
      <p className={css.note}>무료 횟수는 구글이 계정마다 다르게 정하고 미리 알려 주지 않습니다. 언제든 {plan ? 'Claude 구독으로 되돌릴' : '다른 AI로 바꿀'} 수 있습니다.</p>
    </Dialog>
  );
}

function Pick({role, data: {settings: {ai}, ai: {keys, plan}}, onClose}: {role: Role; data: SettingsData; onClose: () => void}) {
  const [maker, setMaker] = useState<Maker>(ai[role].maker === 'claude' && !plan ? 'gemini' : ai[role].maker), first = (m: Maker) => (m === ai[role].maker ? ai[role].model : m === 'custom' ? ai.custom?.model ?? '' : role === 'light' ? (m === 'gemini' ? FREE_AI.light.model : MODELS[m].at(-1)!.id) : MODELS[m][0]!.id), [model, setModel] = useState(first(maker)), [list, setList] = useState<string[] | null>(null), [busy, setBusy] = useState(false), [agreed, setAgreed] = useState(false);
  const known = MODELS[maker].some((m) => m.id === model), [other, setOther] = useState(!known && maker !== 'custom');
  const turn = (m: Maker) => { setMaker(m); setModel(first(m)); setList(null); setOther(m !== 'custom' && !MODELS[m].some((x) => x.id === first(m))); };
  const load = async () => { setBusy(true); const seen = await act(server.settings.keys[':name'].check.$post({param: {name: maker as KeyName}})); setBusy(false); if (seen) setList(seen.models); };
  const needs: Exclude<KeyName, 'custom'>[] = [...(maker === 'claude' || maker === 'custom' ? [] : [maker]), ...(role === 'main' && maker !== 'claude' ? ['tavily' as const] : [])];
  const warn = maker === 'gemini' && ![ai.main.maker, ai.light.maker].includes('gemini'), custom = maker === 'custom' ? ai.custom : null, name = maker === 'custom' ? custom?.model ?? '' : model.trim();
  const ready = needs.every((k) => keys[k]) && (!warn || agreed) && (maker !== 'custom' || custom) && /^[\w./:@-]{1,120}$/.test(name);
  const row = (id: string, title: string, note: ReactNode) => <Radio key={id} checked={!other && name === id} onPick={() => { setOther(false); setModel(id); }}><span className={css.model}><b>{title}</b><span>{episode(ai, role, {maker, model: id})}</span></span><small>{note}</small></Radio>;
  return (
    <Dialog title={ROLES.find(([r]) => r === role)![1]} width={600} onClose={onClose} foot={<><Button onClick={onClose}>취소</Button><span className={ui.gap} /><Button look="primary" disabled={!ready} onClick={() => choose({main: ai.main, light: ai.light, [role]: {maker, model: name}}, agreed, onClose)}>이 AI로 바꾸기</Button></>}>
      <label className={ui.label} htmlFor="maker">회사</label>
      <select id="maker" className={ui.input} value={maker} onChange={(e) => turn(e.target.value as Maker)}>{MAKERS.filter((m) => m !== 'claude' || plan).map((m) => <option key={m} value={m}>{NAME[m]}{m === 'claude' || m === 'custom' || keys[m] ? '' : ' (키 없음)'}</option>)}</select>
      {maker === 'custom' && !custom ? <div className={css.gap}><CustomForm /></div> : (
        <div className={css.gap}>
          <div className={ui.row}><span className={ui.label}>모델</span><span className={ui.gap} /><span className={ui.s}>1분 영상 한 편의 예상 금액</span></div>
          <div role="radiogroup" aria-label="모델">
            {custom ? row(custom.model, custom.model, new URL(custom.url).host) : MODELS[maker].map((m) => row(m.id, m.name, m.note))}
            {maker !== 'custom' && maker !== 'claude' && <Radio checked={other} onPick={() => { setOther(true); setModel(''); }}><b>다른 모델</b><small>{maker === 'gemini' ? '무료로 쓸 수 있는 모델인지 구글의 가격표에서 확인해 주세요' : '가격을 몰라서 시작할 때마다 금액을 모른다고 알립니다'}</small></Radio>}
          </div>
          {other && <div className={ui.row} style={{gap: 8, marginTop: 8}}><input className={ui.input} aria-label="모델 이름" list="models" spellCheck={false} placeholder="모델 이름" value={model} onChange={(e) => setModel(e.target.value)} /><datalist id="models">{list?.map((m) => <option key={m} value={m} />)}</datalist><Button disabled={busy || !keys[maker as KeyName]} onClick={load}>{busy ? '불러오는 중' : list ? `${list.length}개 불러옴` : '목록 불러오기'}</Button></div>}
        </div>
      )}
      {warn && <Warning agreed={agreed} onAgree={setAgreed} />}
      <Needs names={needs} keys={keys} />
      {isPaid({maker, model: name}, ai.custom) && <p className={css.note}>작업을 시작할 때마다 예상 금액을 먼저 보여 드리고, 확인해야 시작합니다.</p>}
    </Dialog>
  );
}
/** 다른 화면이 쓰는 한 줄: 이 일을 어떤 AI가 하고 돈이 드는가 */
export function useAiNote(task: Parameters<typeof choiceFor>[1]) {
  const {data} = useSettings(), ai = data?.settings.ai;
  if (!ai) return '';
  const c = choiceFor(ai, task);
  // 서버에는 Claude 구독이 없다. 처음 값 그대로면 아직 고르지 않은 것이다
  if (c.maker === 'claude' && !data.ai.plan) return '글을 쓸 AI를 아직 고르지 않았습니다. 설정의 “글 AI”에서 먼저 골라 주세요.';
  return isPaid(c, ai.custom) ? `시작하기 전에 ${nameOf(c)}의 예상 금액을 보여 드립니다.` : `${c.maker === 'claude' ? 'Claude 구독을' : c.maker === 'custom' ? '직접 입력한 AI를' : `${NAME[c.maker]}를`} 쓰고 추가 비용은 없습니다.`;
}

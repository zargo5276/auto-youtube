import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useQuery} from '@tanstack/react-query';
import {LIMITS} from '../../look.ts';
import {NAME, SPEAK, SPEAKERS, type Speaker} from '../../models.ts';
import {checksOf, SCRIPTS, worst} from '../../my-voice.ts';
import {act, ApiError, client, read, server, uploadVoice, useSettings, type Mine} from '../api.ts';
import {HomeFrame} from '../frame.tsx';
import {useLeave} from '../leave.ts';
import {Listen, VOICES} from '../listen.tsx';
import {part, Radio} from '../parts.tsx';
import {startRecording, type MicTrouble, type Recording} from '../recorder.ts';
import {HERE, SITE, useSigned} from '../site.ts';
import {Button, clock, cx, dayText, Dialog, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import {KeyForm} from './Ai.tsx';
import css from './Voices.module.css';

/** 목소리 메뉴. 내 목소리를 녹음하거나 올리고, 회사에 복제 목소리를 만들고 지운다. 듣기와 검사는 모두 이 PC에서 한다 */

export const useMine = () => useQuery({queryKey: ['my-voices'], queryFn: () => read(server['my-voices'].$get()), enabled: useSigned()});
const reload = () => client.invalidateQueries({queryKey: ['my-voices']});
const put = (v: Mine | null, id = v?.id) => client.setQueryData<{voices: Mine[]; broken: string[]}>(['my-voices'], (old) => old && {...old, voices: v === null ? old.voices.filter((x) => x.id !== id) : old.voices.some((x) => x.id === id) ? old.voices.map((x) => (x.id === id ? v : x)) : [v, ...old.voices]});

export function Voices() {
  const {data, error} = useMine(), [picked, setPicked] = useState<string | null>(null), [adding, setAdding] = useState(false);
  if (adding) return <AddVoice onClose={(id) => { setAdding(false); if (id) setPicked(id); }} />;
  if (!data) return <HomeFrame title="목소리">{error && <div style={{padding: 26}}><Notice tone="bad" icon="warn" title="목소리를 불러오지 못했습니다">{error.message}</Notice></div>}</HomeFrame>;
  const v = data.voices.find((x) => x.id === picked) ?? data.voices[0], add = <Button look="primary" icon="mic" onClick={() => setAdding(true)}>내 목소리 추가</Button>;
  return (
    <HomeFrame title="목소리" action={data.voices.length > 0 && add}>
      <div className={css.page}>
        <div className={part.work}><div className={css.list}>
          {data.broken.length > 0 && <div style={{marginBottom: 16}}><Notice tone="bad" icon="warn" title={`읽지 못한 목소리가 ${data.broken.length}개 있습니다`}>data\voices 폴더의 {data.broken.join(', ')}에 있는 voice.json이 없거나 깨졌습니다. 녹음 파일은 그대로 두었습니다.</Notice></div>}
          {v ? <>
            <h2>내 목소리</h2>
            <div role="listbox" aria-label="내 목소리">{data.voices.map((x) => (
              <div key={x.id} className={cx(css.row, css.pick)} role="option" tabIndex={0} aria-selected={x.id === v.id} aria-label={x.name} onClick={() => setPicked(x.id)} onKeyDown={(e) => { if (e.target === e.currentTarget && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); setPicked(x.id); } }}>
                {x.here ? <Listen src={`/api/my-voices/${x.id}/sound`} label={x.name} /> : <span />}<span><b>{x.name}</b><small>{x.here ? `${dayText(x.made)}, ${Math.round(x.measured.seconds)}초 녹음` : `${HERE}에서는 삭제함`}</small></span><span className={ui.s}>{stateText(x)}</span>
              </div>
            ))}</div>
          </> : <div className={css.first}>
            <h2>내 목소리로 대본을 읽게 합니다</h2>
            <p>짧은 대본을 한 번만 읽어 녹음하면, AI가 그 목소리로 앞으로 만들 영상의 대본을 읽습니다. 녹음은 {HERE}에만 저장하고, 목소리를 만들 회사를 고르고 확인하기 전에는 밖으로 보내지 않습니다.</p>
            {add}
          </div>}
          <h2>기본 목소리</h2>
          <p className={ui.s}>{HERE}에서 읽어 비용이 없습니다. 영상마다 더빙에서 고릅니다.</p>
          {VOICES.map((x) => <div key={x.id} className={css.row}><Listen src={`/api/voices/${x.id}`} label={x.name} /><span><b>{x.name}</b><small>{x.about}</small></span></div>)}
        </div></div>
        {v ? <Detail key={v.id} voice={v} /> : <How />}
      </div>
    </HomeFrame>
  );
}
function stateText({here, clones, measured, script}: Mine) {
  if (!here) return clones.every((c) => c.state === 'lost') ? '회사에서 찾지 못함' : '회사에 남아 있음';
  const on = clones.filter((c) => c.state === 'ready').map((c) => NAME[c.maker]);
  return on.length ? `${on.join(', ')}에서 사용 가능` : clones.length ? '상태 확인 필요' : worst(checksOf({measured, script})) === 'bad' ? '다시 녹음 필요' : '목소리 만들기 전';
}

/** 아직 내 목소리가 없을 때. 무엇을 하게 되는지와 읽을 대본의 첫 문단을 미리 보인다 */
function How() {
  return (
    <aside className={cx(part.pane, part.right)} aria-label="내 목소리를 만드는 순서">
      <div className={part.head}><h2>만드는 순서</h2></div>
      <div className={part.scroll}>
        <ol className={css.how}>
          <li><b>대본을 읽어 녹음합니다</b><span>{Object.values(SCRIPTS).map((s) => s.name).join('이나 ')}을 고릅니다. 가지고 있는 녹음 파일도 됩니다.</span></li>
          <li><b>녹음을 검사합니다</b><span>길이, 음량, 잡음을 확인하고 고칠 것을 알려 드립니다.</span></li>
          <li><b>목소리를 만들 회사를 고릅니다</b><span>{SPEAKERS.map((m) => NAME[m]).join(', ')} 가운데 하나만 있어도 됩니다. 그 회사의 API 키가 필요합니다.</span></li>
          <li><b>한 문장을 들어 보고 씁니다</b><span>영상의 더빙에서 내 목소리를 고릅니다.</span></li>
        </ol>
        <div className={part.box}><h3>{SCRIPTS.one.name}의 첫 문단</h3><p className={css.read}>{SCRIPTS.one.paragraphs[0]}</p></div>
      </div>
    </aside>
  );
}

/* ───────── 목소리 하나 ───────── */

/** 고칠 것이 위에 오게 한다 */
const RANK = {bad: 0, ok: 1, good: 2, none: 3};
function Detail({voice: v}: {voice: Mine}) {
  const [asking, setAsking] = useState<'name' | 'remove' | null>(null), [name, setName] = useState(v.name), checks = checksOf(v).toSorted((a, b) => RANK[a.grade] - RANK[b.grade]), grade = worst(checks), left = checks.filter((c) => c.tip !== null);
  const rename = async () => { const made = await act(server['my-voices'][':v'].$patch({param: {v: v.id}, json: {name: name.trim()}})); if (made) { put(made); setAsking(null); } };
  return (
    <aside className={cx(part.pane, part.right)} aria-label="목소리 정보">
      <div className={part.head}><h2>{v.name}</h2></div>
      <div className={part.scroll}>
        {v.here ? <>
          {grade === 'bad' ? <Notice tone="bad" icon="warn" title="다시 녹음해야 합니다">아래 녹음 검사에서 까닭을 보고 다시 녹음해 주세요. 이 녹음으로는 목소리를 만들 수 없습니다.</Notice> : grade === 'ok' ? <Notice tone="ask" icon="warn" title="쓸 수 있지만 다시 녹음하면 더 좋습니다">아래 녹음 검사에 적힌 것을 고치면 목소리가 더 비슷해집니다.</Notice> : <Notice icon="check" title="녹음 검사를 통과했습니다">울림이나 다른 사람의 목소리는 자동으로 찾지 못합니다. 직접 들어 봐 주세요.</Notice>}
          <Makers voice={v} blocked={grade === 'bad'} />
          <details className={part.box} open={grade !== 'good'}><summary><b>녹음 검사</b> <span className={ui.s}>{left.length ? `확인할 것 ${left.length}개` : '모두 통과'}</span></summary>
            <table className={css.checks}><tbody>{checks.map((c) => <tr key={c.id}><td>{c.name}{c.tip && <small>{c.tip}</small>}</td><td className={cx(c.grade === 'bad' && css.bad)}>{c.grade === 'bad' ? `다시 녹음, ${c.value}` : c.value}</td></tr>)}</tbody></table>
            <p className={ui.s} style={{marginTop: 8}}>읽은 글이 대본과 글자까지 같은지는 검사하지 않습니다.</p>
          </details>
        </> : <><Notice tone="ask" icon="warn" title={v.clones.every((c) => c.state === 'lost') ? '회사에 목소리가 남아 있을 수 있습니다' : '회사에 목소리가 남아 있습니다'}>{HERE}의 녹음은 삭제했습니다. 아래에서 회사에 남은 목소리도 삭제해 주세요.</Notice><Makers voice={v} blocked /></>}
      </div>
      {v.here && <div className={part.foot}><Button size="small" icon="pen" onClick={() => setAsking('name')}>이름 바꾸기</Button><Button size="small" icon="trash" onClick={() => setAsking('remove')}>삭제</Button></div>}
      {asking === 'name' && <Dialog title="이름 바꾸기" width={420} onClose={() => setAsking(null)} foot={<><Button onClick={() => setAsking(null)}>취소</Button><span className={ui.gap} /><Button look="primary" disabled={!name.trim()} onClick={rename}>저장</Button></>}><input className={ui.input} aria-label="목소리 이름" maxLength={30} autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Dialog>}
      {asking === 'remove' && <RemoveDialog voice={v} onClose={() => setAsking(null)} />}
    </aside>
  );
}

function RemoveDialog({voice: v, onClose}: {voice: Mine; onClose: () => void}) {
  const [busy, setBusy] = useState(false), [why, setWhy] = useState<ApiError | null>(null), makers = v.clones.map((c) => NAME[c.maker]).join(', ');
  const remove = async (only?: 'here') => {
    setBusy(true);
    const made = await act(server['my-voices'][':v'].$delete({param: {v: v.id}, query: {only}}), setWhy);
    setBusy(false);
    if (!made) return void reload();
    put(made.voice, v.id);
    toast(made.voice ? `${HERE}의 녹음을 삭제했습니다. 회사에는 목소리가 남아 있습니다` : '목소리를 삭제했습니다');
    onClose();
  };
  return (
    <Dialog title={`“${v.name}” 목소리를 삭제할까요?`} width={480} onClose={onClose} foot={<><Button disabled={busy} onClick={onClose}>취소</Button><span className={ui.gap} />{busy && <Spinner />}{why && <Button disabled={busy} onClick={() => remove('here')}>{HERE}에서만 삭제</Button>}<Button look="warn" disabled={busy} onClick={() => remove()}>{why ? '다시 시도' : '삭제'}</Button></>}>
      <p>{makers ? `${makers}에 만든 목소리를 먼저 삭제하고, ${HERE}의 녹음을 삭제합니다.` : `${HERE}의 녹음을 삭제합니다.`} 되돌릴 수 없습니다. 이 목소리로 이미 만든 음성과 영상은 그대로 남지만, 문장을 고쳐도 이 목소리로 다시 읽을 수 없습니다.</p>
      {why && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
    </Dialog>
  );
}

/* ───────── 회사 ───────── */

function Makers({voice: v, blocked}: {voice: Mine; blocked: boolean}) {
  const list = v.here ? SPEAKERS : v.clones.map((c) => c.maker);
  return <><h3 style={{margin: '18px 0 10px'}}>{v.here ? '목소리를 만들 회사' : '목소리가 남은 회사'}</h3>{v.here && <p className={ui.s} style={{margin: '-8px 0 10px'}}>한 곳만 있어도 됩니다. 두 곳에 만들어 비교할 수도 있습니다.</p>}{list.map((maker) => <Maker key={maker} {...{voice: v, maker, blocked}} />)}</>;
}
function Maker({voice: v, maker, blocked}: {voice: Mine; maker: Speaker; blocked: boolean}) {
  const c = v.clones.find((x) => x.maker === maker), {models, needs, sample: [least]} = SPEAK[maker], [open, setOpen] = useState<'send' | 'drop' | 'forget' | null>(null), [busy, setBusy] = useState<string | null>(null), short = v.measured.spoken < least;
  const run = async <T,>(what: string, work: () => Promise<T | undefined>) => { setBusy(what); const made = await work(); setBusy(null); if (made === undefined) void reload(); return made; };
  const check = async () => { const made = await run('확인하고 있습니다', () => act(server['my-voices'][':v'].clones[':maker'].check.$post({param: {v: v.id, maker}}))); if (!made) return; put(made.voice); toast(made.found ? made.voice.clones.find((x) => x.maker === maker)?.state === 'ready' ? '목소리를 사용할 수 있습니다' : '아직 쓸 수 없습니다' : `${NAME[maker]}에서 목소리를 찾지 못했습니다`); };
  const hear = async (model: string) => { if (await run('읽고 있습니다', () => act(server['my-voices'][':v'].try.$post({param: {v: v.id}, json: {maker, model}})))) await reload(); };
  /** 회사에서 지우거나(company), 찾지 못한 것의 기록만 지운다(record) */
  const drop = async (only?: 'record') => { setOpen(null); const made = await run('삭제하고 있습니다', () => act(server['my-voices'][':v'].clones[':maker'].$delete({param: {v: v.id, maker}, query: {only}}))); if (made) { put(made.voice, v.id); toast(only ? '기록을 삭제했습니다' : `${NAME[maker]}에서 목소리를 삭제했습니다`); } };
  const say = !c ? null : c.busy ? '작업 중입니다' : c.state === 'lost' ? `${NAME[maker]}에서 이 목소리를 찾지 못했습니다. 다른 계정이나 그 회사에 남아 있을 수 있습니다. 만들 때 쓴 API 키를 넣고 상태를 확인하거나, 그 회사 사이트에서 확인해 주세요.` : c.unsure ? '녹음을 보냈지만 답을 받지 못했습니다. 만들어졌는지 확인해 주세요.' : c.state === 'waiting' ? '회사에서 목소리를 준비하고 있습니다.' : c.state === 'verify' ? 'ElevenLabs 사이트의 목소리(Voices)에서 본인 확인을 마쳐야 쓸 수 있습니다.' : null;
  return (
    <div className={css.maker} role="group" aria-label={NAME[maker]}>
      <div className={part.row}><b>{NAME[maker]}</b>{v.here && c?.state === 'ready' && <span className={cx(ui.tag, ui.tagGood)}>사용 가능</span>}<span className={ui.gap} />{busy ? <><Spinner told /><span className={ui.s} role="status">{busy}</span></> : !c ? <Button size="small" disabled={blocked || short} onClick={() => setOpen('send')}>목소리 만들기</Button> : <><Button size="small" icon="redo" look={c.state === 'ready' ? 'ghost' : undefined} onClick={check}>상태 확인</Button>{c.state === 'lost' ? <Button size="small" look="ghost" onClick={() => setOpen('forget')}>기록 삭제</Button> : <Button size="small" look={v.here ? 'ghost' : undefined} onClick={() => setOpen('drop')}>회사에서 삭제</Button>}</>}</div>
      {say ? <div className={ui.s}>{say}</div> : !c && <div className={ui.s}>{short && !blocked ? `${least}초보다 길게 말한 녹음이 필요합니다. 이 녹음은 ${Math.round(v.measured.spoken)}초입니다.` : needs}</div>}
      {v.here && c?.state === 'ready' && models.map((m) => <div key={m.id} className={part.row}>{v.tried[m.id] && <Listen src={`/api/my-voices/${v.id}/try/${maker}/${m.id}?v=${v.tried[m.id]}`} label={`${m.name}로 읽은 목소리`} />}<span><b>{m.name}</b><br /><span className={ui.s}>{m.note}</span></span><span className={ui.gap} /><Button size="small" disabled={busy !== null} aria-label={`${m.name}로 한 문장 읽기`} onClick={() => hear(m.id)}>{v.tried[m.id] ? '다시 읽기' : '한 문장 읽기'}</Button></div>)}
      {open === 'send' && <SendDialog {...{voice: v, maker}} onClose={() => setOpen(null)} />}
      {open === 'drop' && <Dialog title={`${NAME[maker]}에서 목소리를 삭제할까요?`} width={440} onClose={() => setOpen(null)} foot={<><Button onClick={() => setOpen(null)}>취소</Button><span className={ui.gap} /><Button look="warn" onClick={() => void drop()}>삭제</Button></>}><p>{v.here ? `${HERE}의 녹음은 그대로 있어 나중에 다시 만들 수 있습니다. 이미 만든 음성과 영상도 바뀌지 않습니다.` : '삭제하면 이 목소리는 목록에서도 사라집니다.'}</p></Dialog>}
      {open === 'forget' && <Dialog title="이 기록을 삭제할까요?" width={440} onClose={() => setOpen(null)} foot={<><Button onClick={() => setOpen(null)}>취소</Button><span className={ui.gap} /><Button look="warn" onClick={() => void drop('record')}>기록만 삭제</Button></>}><p>{NAME[maker]}에서 이 목소리를 찾지 못했지만, 다른 계정에 남아 있을 수 있습니다. 기록을 삭제하면 여기서는 다시 찾거나 삭제할 수 없습니다. 남은 목소리는 그 회사 사이트에서 직접 삭제해야 합니다.</p></Dialog>}
    </div>
  );
}

/** 녹음을 밖으로 보내기 전의 마지막 확인. 확인 둘을 모두 켜야 보낸다 */
function SendDialog({voice: v, maker, onClose}: {voice: Mine; maker: Speaker; onClose: () => void}) {
  const {data} = useSettings(), {where, keeps, learns, needs, page, sample: [, most], models} = SPEAK[maker], [heard, setHeard] = useState(false), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(false), [why, setWhy] = useState<ApiError | null>(null), key = data?.ai.keys[maker];
  const send = async () => {
    setBusy(true);
    setWhy(null);
    const made = await act(server['my-voices'][':v'].clones.$post({param: {v: v.id}, json: {maker, model: models[0]!.id, heard: true, agreed: true}}), setWhy);
    setBusy(false);
    if (!made) return void reload();
    put(made);
    toast(made.clones.find((c) => c.maker === maker)?.state === 'ready' ? `${NAME[maker]}에 목소리를 만들었습니다` : '목소리를 보냈습니다. 준비가 끝나면 쓸 수 있습니다');
    onClose();
  };
  return (
    <Dialog title={`${NAME[maker]}에 녹음을 보냅니다`} width={560} onClose={() => { if (!busy) onClose(); }} foot={<><Button disabled={busy} onClick={onClose}>취소</Button><span className={ui.gap} />{busy && <><Spinner told /><span className={ui.s} role="status">1~2분 걸릴 수 있습니다</span></>}<Button look="primary" disabled={busy || !heard || !agreed || !key} onClick={send}>보내고 목소리 만들기</Button></>}>
      <dl className={css.told}>
        <dt>보내는 것</dt><dd>“{v.name}” 녹음의 앞부분 최대 {Math.min(most, Math.ceil(v.measured.seconds))}초. 이름과 대본은 보내지 않습니다.</dd>
        <dt>받는 곳</dt><dd>{where}</dd>
        <dt>보관</dt><dd>{keeps}</dd>
        <dt>AI 학습</dt><dd>{learns}</dd>
        <dt>비용</dt><dd>{needs}</dd>
      </dl>
      <p className={ui.s}><a href={page} target="_blank" rel="noreferrer">{NAME[maker]}의 보관 안내</a></p>
      {data && !key && <div style={{marginTop: 14}}><KeyForm name={maker} /></div>}
      <div style={{marginTop: 12}}>
        <label className={part.checkbox}><input type="checkbox" checked={heard} onChange={(e) => setHeard(e.target.checked)} /><span>녹음을 들어 보았고, 울림이나 다른 사람의 목소리가 없습니다</span></label>
        <label className={part.checkbox}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{v.owner === 'self' ? '내 목소리이고' : '목소리 주인에게 이 회사로 보내도 된다는 허락을 받았고'}, 위의 내용을 확인했습니다</span></label>
      </div>
      {why && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
    </Dialog>
  );
}

/* ───────── 녹음하기와 파일 올리기 ───────── */

const MIC: Record<MicTrouble, [string, string]> = {
  denied: ['마이크를 사용할 수 없습니다', '주소창 왼쪽의 아이콘에서 마이크를 허용하고 다시 눌러 주세요. 윈도 설정의 개인 정보에서 마이크가 꺼져 있을 수도 있습니다.'],
  none: ['연결된 마이크가 없습니다', '마이크를 연결하고 다시 누르거나, 휴대폰으로 녹음한 파일을 올려 주세요.'], broken: ['녹음을 시작하지 못했습니다', '다른 프로그램이 마이크를 쓰고 있는지 확인하고 다시 눌러 주세요.'],
};
type Way = 'record' | 'file';

function AddVoice({onClose}: {onClose: (id?: string) => void}) {
  const [way, setWay] = useState<Way>('record'), [script, setScript] = useState<'one' | 'three' | 'free'>('one'), [name, setName] = useState(''), [owner, setOwner] = useState<'self' | 'allowed'>('self'), [agreed, setAgreed] = useState(false);
  const [got, setGot] = useState<Recording | null>(null), [busy, setBusy] = useState(false), [why, setWhy] = useState<{message: string; next: string} | null>(null), [on, setOn] = useState(false), [leaving, setLeaving] = useState<{go: () => void} | null>(null), sending = useRef<AbortController>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; sending.current?.abort(); }; }, []);
  const take = (r: Recording | null) => { setGot(r); setWhy(null); };
  /** 녹음하는 중이거나 저장하지 않은 녹음이 있으면 먼저 묻는다 */
  const unsaved = on || got !== null, leave = (go: () => void) => (unsaved ? setLeaving({go}) : go());
  useLeave(unsaved, (go) => setLeaving({go}));
  const turn = (next: Way) => { setWay(next); setOn(false); setGot(null); setWhy(null); setScript(next === 'file' ? 'free' : 'one'); };
  const save = async () => {
    if (!got) return;
    setBusy(true);
    setWhy(null);
    sending.current = new AbortController();
    const made = await uploadVoice(got.file, {name: name.trim(), owner, source: way, script}, setWhy, sending.current.signal);
    if (!alive.current) return;
    setBusy(false);
    if (!made) return;
    put(made);
    await reload();
    onClose(made.id);
  };
  const missing = !got ? (way === 'record' ? '먼저 녹음해 주세요' : '먼저 파일을 골라 주세요') : !name.trim() ? '목소리 이름을 적어 주세요' : !agreed ? '목소리 주인 확인이 필요합니다' : null;
  return (
    <HomeFrame title="내 목소리 추가" action={<Button icon="x" onClick={() => leave(onClose)}>닫기</Button>}>
      <div className={css.page}>
        <div className={part.work}><div className={css.record}>
          <div className={css.bar}><Segmented label="넣는 방법" value={way} options={[{value: 'record', text: '지금 녹음', icon: 'mic'}, {value: 'file', text: '파일 올리기', icon: 'up'}]} onChange={(next) => { if (next !== way) leave(() => turn(next)); }} /><span className={ui.gap} /><Segmented label="읽을 대본" value={script} options={[{value: 'one', text: '1분 대본'}, {value: 'three', text: '3분 대본'}, {value: 'free', text: '대본 없이'}]} onChange={setScript} /></div>
          {way === 'record' ? <><Script script={script} /><Deck {...{got, on, setOn}} onGot={take} /></> : <><FileIn got={got} onGot={take} script={script} /><span /></>}
        </div></div>
        <aside className={cx(part.pane, part.right)} aria-label="저장할 정보와 안내">
          <div className={part.head}><h2>저장할 정보</h2></div>
          <div className={part.scroll}>
            <label className={ui.label} htmlFor="voice-name">목소리 이름</label><input id="voice-name" className={ui.input} maxLength={30} placeholder="예: 차분한 내 목소리" value={name} onChange={(e) => setName(e.target.value)} />
            <h3 style={{marginTop: 16}}>누구의 목소리인가요?</h3>
            <div role="radiogroup" aria-label="목소리 주인"><Radio checked={owner === 'self'} onPick={() => { setOwner('self'); setAgreed(false); }}>내 목소리</Radio><Radio checked={owner === 'allowed'} onPick={() => { setOwner('allowed'); setAgreed(false); }}>허락받은 다른 사람의 목소리</Radio></div>
            <label className={part.checkbox}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{owner === 'self' ? '이 녹음은 내 목소리입니다' : 'AI로 목소리를 만들어 영상에 써도 된다는 허락을 받았습니다'}</span></label>
            <p className={ui.s}>녹음은 {SITE ? '서버' : '이 PC의 data\\voices 폴더'}에만 저장합니다. 허락 없이 가족, 친구, 유명인의 목소리를 넣지 마세요.</p>
            {why && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
            <Guide />
          </div>
          <div className={part.foot}><Button look="primary" icon="check" disabled={busy || missing !== null} onClick={save}>검사하고 저장</Button>{busy ? <><Spinner told /><span className={ui.s} role="status">녹음을 검사하고 있습니다</span></> : missing && <span className={ui.s}>{missing}</span>}</div>
        </aside>
      </div>
      {leaving && <Dialog title="녹음을 저장하지 않고 나갈까요?" width={420} onClose={() => setLeaving(null)} foot={<><Button onClick={() => setLeaving(null)}>계속하기</Button><span className={ui.gap} /><Button look="warn" onClick={() => { setLeaving(null); leaving.go(); }}>저장하지 않고 나가기</Button></>}><p>{on ? '지금 나가면 녹음을 멈추고, 녹음한 것이 사라집니다.' : '지금 나가면 방금 넣은 녹음이 사라집니다.'}</p></Dialog>}
    </HomeFrame>
  );
}

const Script = ({script}: {script: 'one' | 'three' | 'free'}) => (
  <div className={css.script} tabIndex={0} aria-label="읽을 대본">{script === 'free' ? <p>평소 말하는 속도로 1분쯤 이야기해 주세요. 해설 영상에 쓸 목소리이니, 친구에게 재미있는 이야기를 들려주듯 말하면 됩니다.</p> : SCRIPTS[script].paragraphs.map((p) => <p key={p.slice(0, 20)}>{p}</p>)}</div>
);

/** 녹음 버튼, 지난 시간, 들어오는 소리의 크기 */
function Deck({got, onGot, on, setOn}: {got: Recording | null; onGot: (r: Recording | null) => void; on: boolean; setOn: (on: boolean) => void}) {
  const [starting, setStarting] = useState(false), [level, setLevel] = useState(0), [at, setAt] = useState(0), [silent, setSilent] = useState(false), [why, setWhy] = useState<MicTrouble | null>(null), now = useRef<{stop: () => Promise<Recording>; cancel: () => void}>(null), top = useRef(0), gone = useRef(false), opening = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; now.current?.cancel(); }; }, []);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { if (!got) return setSrc(null); const url = URL.createObjectURL(got.file); setSrc(url); return () => URL.revokeObjectURL(url); }, [got]);
  const end = async () => { const r = now.current; if (!r) return; now.current = null; setOn(false); setLevel(0); const made = await r.stop(); if (gone.current) return; onGot(made); };
  const begin = async () => {
    // 마이크를 여는 사이에 또 누르면 먼저 연 마이크를 끌 수 없게 된다
    if (opening.current || now.current) return;
    opening.current = true;
    setStarting(true);
    setWhy(null);
    onGot(null);
    top.current = 0;
    setSilent(false);
    setAt(0);
    const made = await startRecording({most: LIMITS.voiceSeconds, onLevel: (l, s) => { top.current = Math.max(top.current, l); setLevel(l); setAt(s); setSilent(s > 3 && top.current < 0.01); }, onEnd: () => void end()});
    opening.current = false;
    if (!gone.current) setStarting(false);
    if (typeof made === 'string') return setWhy(made);
    if (gone.current) return made.cancel();
    now.current = made;
    setOn(true);
  };
  // 귀에 들리는 크기에 가깝게 -50dB부터 0dB까지를 편다
  const width = level > 0 ? Math.max(0, Math.min(100, (1 + (20 * Math.log10(level)) / 50) * 100)) : 0;
  return (
    <div className={css.deck}>
      {on ? <Button look="warn" size="large" icon="pause" onClick={() => void end()}>녹음 끝내기</Button> : <Button look={got ? undefined : 'primary'} size="large" icon="mic" disabled={starting} onClick={begin}>{got ? '다시 녹음' : '녹음 시작'}</Button>}
      <div>{why ? <Notice tone="bad" icon="warn" title={MIC[why][0]}>{MIC[why][1]}</Notice> : silent ? <Notice tone="ask" icon="warn" title="소리가 들리지 않습니다">마이크가 꺼져 있거나 다른 마이크가 선택되어 있는지 확인해 주세요.</Notice> : on ? <><div className={css.level} role="meter" aria-label="마이크 소리 크기" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}><i data-hot={level > 0.97 || undefined} style={{width: `${width}%`}} /></div><p className={ui.s} style={{marginTop: 6}}>{level > 0.97 ? '소리가 너무 큽니다. 조금 떨어져 주세요.' : '틀리면 1초 쉬고 그 문장을 처음부터 다시 읽으면 됩니다'}</p></> : got ? <div className={part.row}>{src && <Listen src={src} label="방금 한 녹음" />}<span>{Math.floor(got.seconds)}초 녹음했습니다. 들어 보고 저장해 주세요.</span></div> : <span className={ui.s}>먼저 10초만 녹음해 내 목소리만 또렷한지 들어 보세요</span>}</div>
      <span className={css.time}>{clock(on ? at : got?.seconds ?? 0)}</span>
    </div>
  );
}

function FileIn({got, onGot, script}: {got: Recording | null; onGot: (r: Recording | null) => void; script: 'one' | 'three' | 'free'}) {
  const input = useRef<HTMLInputElement>(null), [why, setWhy] = useState<string | null>(null);
  const take = (file?: File) => { if (!file) return; const big = file.size > LIMITS.voiceFile * 1024 * 1024; setWhy(big ? `${LIMITS.voiceFile}MB보다 작은 파일을 골라 주세요.` : null); onGot(big ? null : {file, seconds: 0}); };
  return (
    <div className={css.script} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); take(e.dataTransfer.files[0]); }}>
      <div className={css.drop}>
        <h2>휴대폰으로 녹음한 파일을 올려 주세요</h2>
        <span>기본 녹음 앱으로 녹음한 원본이 가장 좋습니다. WAV, M4A, MP3, AAC, OGG 파일을 여기로 끌어다 놓거나 골라 주세요.</span>
        <div className={part.row}><Button look={got ? undefined : 'primary'} icon="fold" onClick={() => input.current?.click()}>{got ? '다른 파일 선택' : '파일 선택'}</Button>{got && <b>{got.file.name}</b>}</div>
        <input ref={input} type="file" hidden aria-label="녹음 파일" accept=".wav,.m4a,.mp3,.aac,.ogg,audio/*" onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />
        {why && <Notice tone="bad" icon="warn" title="파일이 너무 큽니다">{why}</Notice>}
      </div>
      {script !== 'free' && <div style={{marginTop: 34}}>{SCRIPTS[script].paragraphs.map((p) => <p key={p.slice(0, 20)}>{p}</p>)}</div>}
    </div>
  );
}

const Fold = ({title, open, children}: {title: string; open?: boolean; children: ReactNode}) => <details open={open}><summary><b>{title}</b></summary>{children}</details>;
const Guide = () => (
  <div className={css.guide}>
    <h3 style={{marginBottom: 8}}>녹음 안내</h3>
    <Fold title="어디서 녹음하나요?" open><p>침대, 커튼, 옷이 있는 방이 좋습니다. 소리가 덜 울립니다. 욕실, 주방, 빈방은 피하고 에어컨, 선풍기, 텔레비전을 꺼 주세요.</p></Fold>
    <Fold title="무엇으로 녹음하나요?"><ul><li>휴대폰: 입에서 한 뼘쯤 떨어진 곳에 세워 두세요. 손에 들면 부스럭거리는 소리가 들어갑니다.</li><li>줄 달린 이어폰: 마이크가 옷이나 머리카락에 스치지 않게 해 주세요.</li><li>노트북: 바람 소리가 나면 휴대폰이 낫습니다.</li><li>무선 이어폰은 소리가 뭉개질 수 있어 권하지 않습니다.</li></ul></Fold>
    <Fold title="어떻게 읽나요?"><ul><li>처음부터 끝까지 같은 말투와 크기로 읽습니다. AI가 말투까지 따라 합니다.</li><li>평소 속도로, 친구에게 이야기를 들려주듯 읽습니다.</li><li>마이크와의 거리를 그대로 둡니다.</li></ul></Fold>
    <Fold title="잘 안 됐나요?"><ul><li>너무 작으면 마이크를 조금 더 가까이 둡니다.</li><li>찢어지면 한 뼘 더 떨어집니다.</li><li>울리면 옷장 앞이나 침대 옆으로 옮깁니다.</li><li>“ㅍ, ㅌ”에서 퍽퍽 소리가 나면 마이크를 입 옆으로 옮깁니다.</li></ul></Fold>
  </div>
);

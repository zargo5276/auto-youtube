import {useState} from 'react';
import {Link} from 'wouter';
import {NAME, readerName, SPEAK, usdText, usdToSpeak} from '../../models.ts';
import type {Voice} from '../../schema.ts';
import {act, client, server, useSettings} from '../api.ts';
import {Listen, VOICES} from '../listen.tsx';
import {Later, useUsual} from '../later.tsx';
import {part, useDraft} from '../parts.tsx';
import {useCurrent, type Line, type Tools} from '../project.tsx';
import {HERE} from '../site.ts';
import {Button, comma, cx, Notice, Segmented, Spinner, ui} from '../ui.tsx';
import css from './Dub.module.css';
import {useMine} from './Voices.tsx';

/** 고른 목소리의 이름. 삭제한 내 목소리로 만든 음성도 계속 쓸 수 있다 */
function useVoiceName() {
  const {data} = useMine();
  return ({speaker, mine}: Voice) => (mine ? data?.voices.find((v) => v.id === mine.id && v.here)?.name ?? '삭제한 내 목소리' : VOICES.find((v) => v.id === speaker)?.name ?? `${speaker}번 목소리`);
}
/** 회사에 읽힐 글자 수로 어림한 금액 */
const about = (mine: NonNullable<Voice['mine']>, chars: number) => { const usd = usdToSpeak(mine, chars); return `${usd < 0.01 ? '' : '약 '}${usdText(usd)}`; };

/** 확정하고 바뀐 문장만 더빙한다 */
export async function startDub(t: Tools) {
  await t.settle();
  if (await act(server.projects[':p'].confirm.$post({param: {p: t.id}, json: {what: 'script'}}))) await t.run('dub');
}

/* ───────── 더빙 탭 ───────── */

export function Dub({line, at}: {line: Line; at: number}) {
  const t = useCurrent(), usual = useUsual(), {view, job, voice} = t.data, own = t.project.voice, name = useVoiceName()(own), takes = voice.lines.find((v) => v.line_id === line.id), any = view.lines.some((l) => l.voice !== 'none'), [choosing, setChoosing] = useState(false);
  if (t.running === 'dub' && job?.ahead != null) return <div className={part.scroll}><Notice icon="clock" title={`앞에 ${job.ahead}명이 있습니다`}>서버는 더빙과 영상 만들기를 한 번에 하나씩 합니다. 차례가 되면 저절로 시작합니다. 창을 닫아도 차례는 그대로입니다.</Notice><Later /></div>;
  if (t.running === 'dub') return <div className={part.scroll}><Notice title={own.mine ? `“${name}” 목소리로 더빙하는 중입니다` : `${name}로 더빙하는 중입니다`}>음성 길이에 맞춰 장면의 길이가 정해집니다.<div className={part.progress}><i style={{width: `${job?.step === '더빙' && job.total ? (job.done / job.total) * 100 : 0}%`}} /></div>{job?.step === '더빙' ? `문장 ${job.done}/${job.total} 완료` : `${job?.step} 중`}</Notice>{/* 읽을 문장의 수를 안 뒤에 */ job?.step === '더빙' && <p className={ui.s} style={{marginTop: 10}}>{usual}.</p>}<Later /></div>;
  if (!any || choosing) return (
    <div className={part.scroll}>
      {any && <><h3>목소리 변경</h3><p className={ui.s} style={{margin: '2px 0 10px'}}>목소리를 바꾸면 대본 전체를 다시 읽습니다. 음성 길이에 맞춰 장면 길이도 다시 정해집니다.</p></>}
      <Voices />
      <p className={ui.s} style={{marginTop: 10}}>{comma(view.letters)}자, 약 {Math.round(view.total)}초. {own.mine ? `${readerName(own.mine)}로 읽습니다. 남은 문장의 예상 비용은 ${about(own.mine, t.data.script.lines.reduce((n, l, i) => n + (view.lines[i]?.voice === 'ok' ? 0 : (l.read_as ?? l.text).length), 0))}이고, 시작하기 전에 다시 확인합니다.` : `${HERE}에서 만들어 비용이 없습니다.`}</p>
      <details className={part.box}><summary><b>목소리 조절</b> <span className={ui.s}>속도, 높낮이, 간격</span></summary><Adjust /></details>
      {any && <div style={{marginTop: 14}}><Button size="small" icon="cl" onClick={() => setChoosing(false)}>문장별 음성 보기</Button></div>}
    </div>
  );
  return (
    <div className={part.scroll}>
      <div className={part.row}><span><span className={ui.s}>선택한 목소리</span><br /><b>{name}</b>{own.mine && <><br /><span className={ui.s}>{readerName(own.mine)}</span></>}</span><span className={ui.gap} /><Button size="small" icon="mic" onClick={() => setChoosing(true)}>목소리 변경</Button></div>
      <LineVoice key={takes?.take ?? 'none'} line={line} at={at} />
    </div>
  );
}

function Voices() {
  const t = useCurrent(), {voice} = t.project, {mine} = voice, {data} = useMine(), change = (patch: Partial<Voice>) => t.change({voice: {...voice, ...patch}}, 0);
  const own = data?.voices.flatMap((v) => (v.here ? v.clones.filter((c) => c.state === 'ready').map((c) => ({v, maker: c.maker})) : [])) ?? [], models = mine ? SPEAK[mine.maker].models : [];
  const row = (key: string, on: boolean, name: string, say: string, src: string, pick: () => void, sound = name) => (
    <div key={key} className={css.voice} role="radio" tabIndex={0} aria-checked={on} aria-label={name} onClick={pick} onKeyDown={(e) => { if (e.target === e.currentTarget && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); pick(); } }}>
      <Listen src={src} label={sound} /><span><b>{name}</b><br /><span className={ui.s}>{say}</span></span>
    </div>
  );
  return (
    <>
      <div role="radiogroup" aria-label="더빙 목소리" className={css.voices}>
        {own.map(({v, maker}) => { const {models: [first]} = SPEAK[maker], model = mine?.id === v.id && mine.maker === maker ? mine.model : first!.id, made = v.tried[model]; return row(`${v.id}${maker}`, mine?.id === v.id && mine.maker === maker, own.filter((x) => x.v.id === v.id).length > 1 ? `${v.name} (${NAME[maker]})` : v.name, `내 목소리, ${readerName({maker, model})}${made ? '' : '. 들리는 것은 원본 녹음'}`, made ? `/api/my-voices/${v.id}/try/${maker}/${model}?v=${made}` : `/api/my-voices/${v.id}/sound`, () => change({mine: {id: v.id, maker, model, owner: v.owner}}), made ? v.name : `${v.name} 원본 녹음`); })}
        {VOICES.map((v) => row(String(v.id), !mine && voice.speaker === v.id, v.name, v.about, `/api/voices/${v.id}`, () => change({speaker: v.id, mine: null})))}
      </div>
      {mine && models.length > 1 && <div style={{marginTop: 10}}><Segmented wide label="읽는 모델" value={mine.model} options={models.map((m) => ({value: m.id, text: m.name}))} onChange={(model) => change({mine: {...mine, model}})} /></div>}
      {!own.length && <p className={ui.s} style={{marginTop: 10}}>내 목소리로 읽게 하려면 <Link href="/voices">목소리 메뉴</Link>에서 먼저 추가해 주세요.</p>}
    </>
  );
}

function Adjust() {
  const t = useCurrent(), {voice} = t.project, change = (patch: Partial<typeof voice>, wait = 0) => t.change({voice: {...voice, ...patch}}, wait);
  return (
    <div>
      <label className={css.adjust}><span>말하기 속도</span><input type="range" min={0.9} max={1.1} step={0.05} value={voice.speed} aria-label="말하기 속도" onChange={(e) => change({speed: Number(e.target.value)}, 400)} /><b>{voice.speed.toFixed(2)}배</b></label>
      <label className={css.adjust}><span>목소리 높낮이</span><input type="range" min={-1} max={1} step={0.5} value={voice.pitch} aria-label="목소리 높낮이" onChange={(e) => change({pitch: Number(e.target.value)}, 400)} /><b>{voice.pitch ? `${voice.pitch > 0 ? '+' : ''}${voice.pitch}반음` : '기본'}</b></label>
      <div className={css.adjust}><span>문장 사이 간격</span><div className={css.rest}><Segmented wide label="문장 사이 간격" value={voice.gap} options={[{value: 0.15, text: '짧게'}, {value: 0.3, text: '보통'}, {value: 0.6, text: '길게'}]} onChange={(gap) => change({gap})} /></div></div>
      <p className={ui.s} style={{marginTop: 8}}>속도, 높낮이, 간격은 바로 적용되고 음성을 다시 만들지 않습니다. 음량은 자동으로 맞춥니다.</p>
      <div style={{marginTop: 8}}><Button size="small" icon="undo" onClick={() => change({speed: 1, pitch: 0, gap: 0.3})}>기본값으로</Button></div>
    </div>
  );
}

/** 두 글에서 다른 부분만 낱말 단위로 꺼낸다 */
function differ(from: string, to: string) {
  const a = from.split(' '), b = to.split(' ');
  while (a.length && b.length && a[0] === b[0]) { a.shift(); b.shift(); }
  while (a.length && b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
  return {from: a.join(' '), to: b.join(' ')};
}

function LineVoice({line, at}: {line: Line; at: number}) {
  const t = useCurrent(), {data} = t, settings = useSettings().data, state = data.view.lines[at]!.voice, own = data.voice.lines.find((v) => v.line_id === line.id), {speed, pitch, mine} = data.project.voice;
  const [busy, setBusy] = useState(false), [always, setAlways] = useState(false), {text: reading, change: setReading, flush} = useDraft(line.read_as ?? line.text, async () => false);
  const param = {p: t.id, l: line.id}, src = (take: string) => `/api/media/${t.id}/voice/${line.id}?${take === own?.take ? `v=${own.out.from}` : `take=${take}`}`;
  const retake = async () => { setBusy(true); await t.settle(); const ok = await act(server.projects[':p'].lines[':l'].take.$post({param})); await t.refresh(); setBusy(false); return Boolean(ok); };
  const use = async (take: string) => { await act(server.projects[':p'].voice.$patch({param: {p: t.id}, json: {line: line.id, take}})); await t.refresh(); };
  const applyReading = async () => {
    const clean = reading.replace(/\s+/g, ' ').trim(), part = differ(line.text, clean);
    if (!clean) return;
    if (always && part.from && part.to && settings) {
      await act(server.settings.$patch({json: {readings: [...settings.settings.readings.filter((r) => r.from !== part.from), part]}}));
      await client.invalidateQueries({queryKey: ['settings']});
    }
    if (await t.editLines((all) => all.map((l) => (l.id === line.id ? {...l, read_as: clean === line.text || (always && part.from) ? null : clean} : l)))) await retake();
  };
  return (
    <>
      <h3 style={{marginTop: 14}}>{at + 1}번 문장의 음성</h3>
      {state !== 'ok' && <div style={{margin: '8px 0'}}><Notice tone="ask" icon="warn" title={state === 'stale' ? '음성 다시 만들기 필요' : '아직 음성이 없습니다'}>{state === 'stale' ? '대사, 발음이나 목소리를 바꿨지만 음성은 바꾸기 전의 것입니다.' : '이 문장만 먼저 만들어 들어 볼 수 있습니다.'}<div style={{marginTop: 8}}><Button look="primary" size="small" icon="mic" disabled={busy || t.running !== null} onClick={retake}>{state === 'stale' ? '음성 다시 만들기' : '음성 만들기'}</Button></div></Notice></div>}
      <p>{line.text}</p>
      {own && <div className={css.voices} role="radiogroup" aria-label="만든 음성" style={{marginTop: 10}}>{own.takes.map((k, i) => (
        <div key={k.id} className={css.voice} role="radio" tabIndex={0} aria-checked={own.take === k.id} aria-label={i ? `다시 읽은 음성 ${i}` : '처음 만든 음성'} onClick={() => { if (own.take !== k.id) void use(k.id); }} onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter' && own.take !== k.id) void use(k.id); }}>
          <Listen src={src(k.id)} label={`${i + 1}번째 음성`} /><span><b>{i ? `다시 읽은 음성 ${i}` : '처음 만든 음성'}</b><br /><span className={ui.s}>{(own.take === k.id ? own.out.seconds : k.seconds).toFixed(1)}초</span></span>
        </div>
      ))}</div>}
      <div className={part.row} style={{marginTop: 8}}>{busy ? <Spinner /> : <Button size="small" icon="redo" disabled={state !== 'ok' || t.running !== null || (own?.takes.length ?? 0) > 2} onClick={retake}>다시 읽기</Button>}<span className={ui.s}>최대 3개까지 만들어 고를 수 있습니다{mine && '. 읽을 때마다 요금이 나갑니다'}</span></div>
      {own && (speed !== 1 || pitch !== 0) && <div className={part.row} style={{marginTop: 8}}><Listen src={`/api/media/${t.id}/voice/${line.id}?take=${own.take}`} label="조절하기 전 음성" /><span className={ui.s}>속도와 높낮이를 조절하기 전 음성</span></div>}
      <div className={part.box}><h3>발음 수정</h3><p className={ui.s}>자막은 그대로 두고 발음만 바꿉니다. 예: 15분 → 십오 분</p>
        <textarea className={ui.input} rows={2} style={{marginTop: 6}} aria-label="발음대로 적은 글" value={reading} onChange={(e) => setReading(e.target.value)} onBlur={flush} />
        <label className={cx(part.row, css.always)}><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> 앞으로도 이렇게 읽기</label>
        <div style={{marginTop: 8}}><Button size="small" icon="check" disabled={busy || t.running !== null || !reading.trim() || reading.trim() === (line.read_as ?? line.text)} onClick={applyReading}>적용하고 다시 읽기</Button></div>
      </div>
      <details className={part.box}><summary><b>목소리 조절</b> <span className={ui.s}>속도, 높낮이, 간격</span></summary><Adjust /></details>
    </>
  );
}

export function DubFoot() {
  const t = useCurrent(), {view} = t.data, left = view.left.source + view.left.fix + view.left.check;
  if (t.running === 'dub') return <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>;
  if (view.dubbed) return <div className={cx(part.foot, ui.s)}>왼쪽에서 문장을 누르면 그 문장의 음성이 나옵니다</div>;
  const some = view.lines.some((l) => l.voice === 'ok');
  return <div className={part.foot}><Button look="primary" icon="mic" disabled={left > 0 || t.running !== null} onClick={() => startDub(t)}>{some ? '남은 문장 더빙' : '이 목소리로 전체 더빙'}</Button>{left > 0 && <span className={ui.s}>사실 확인을 먼저 끝내 주세요</span>}</div>;
}

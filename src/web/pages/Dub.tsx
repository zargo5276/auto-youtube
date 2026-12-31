import {useEffect, useState, useSyncExternalStore} from 'react';
import {act, client, server, useSettings} from '../api.ts';
import {part, useDraft} from '../parts.tsx';
import {useCurrent, type Line, type Tools} from '../project.tsx';
import {Button, comma, cx, Icon, IconButton, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import css from './Dub.module.css';

/** 목소리 후보. 번호는 음성 모델 안의 화자다 */
const VOICES = [{id: 0, name: '여성 목소리', about: '기본 목소리'}, {id: 2, name: '낮은 여성 목소리', about: '낮은 음의 해설'}, {id: 5, name: '높은 남성 목소리', about: '높은 음의 해설'}, {id: 6, name: '남성 목소리', about: '낮은 음의 해설'}];
const nameOf = (speaker: number) => VOICES.find((v) => v.id === speaker)?.name ?? `${speaker}번 목소리`;

/* ───────── 듣기: 한 번에 하나만 ───────── */

const audio = new Audio(), watchers = new Set<() => void>();
let playing: string | null = null;
function setPlaying(next: string | null) { playing = next; for (const w of watchers) w(); }
audio.onended = () => setPlaying(null);
function play(src: string) {
  if (playing === src) { audio.pause(); return setPlaying(null); }
  audio.src = src;
  setPlaying(src);
  audio.play().catch((e: unknown) => {
    // 다른 음성을 눌러 끊긴 것은 오류가 아니다
    if (e instanceof DOMException && e.name === 'AbortError') return;
    setPlaying(null);
    toast('음성을 재생하지 못했습니다. 다시 눌러 주세요');
  });
}
function Listen({src, label}: {src: string; label: string}) {
  const on = useSyncExternalStore((w) => { watchers.add(w); return () => void watchers.delete(w); }, () => playing) === src;
  useEffect(() => () => { if (playing === src) { audio.pause(); setPlaying(null); } }, [src]);
  return <IconButton icon={on ? 'pause' : 'play'} label={on ? `${label} 멈추기` : `${label} 듣기`} className={css.play} onClick={(e) => { e.stopPropagation(); play(src); }} />;
}

/** 확정하고 바뀐 문장만 더빙한다 */
export async function startDub(t: Tools) {
  await t.settle();
  if (await act(server.projects[':p'].confirm.$post({param: {p: t.id}, json: {what: 'script'}}))) await t.run('dub');
}

/* ───────── 더빙 탭 ───────── */

export function Dub({line, at}: {line: Line; at: number}) {
  const t = useCurrent(), {view, job, voice} = t.data, {speaker} = t.project.voice, takes = voice.lines.find((v) => v.line_id === line.id), any = view.lines.some((l) => l.voice !== 'none'), [choosing, setChoosing] = useState(false);
  if (t.running === 'dub') return <div className={part.scroll}><Notice title={`${nameOf(speaker)}로 더빙하는 중입니다`}>음성 길이에 맞춰 장면의 길이가 정해집니다.<div className={part.progress}><i style={{width: `${job?.step === '더빙' && job.total ? (job.done / job.total) * 100 : 0}%`}} /></div>{job?.step === '더빙' ? `문장 ${job.done}/${job.total} 완료` : `${job?.step} 중`}</Notice></div>;
  if (!any || choosing) return (
    <div className={part.scroll}>
      {any && <><h3>목소리 변경</h3><p className={ui.s} style={{margin: '2px 0 10px'}}>목소리를 바꾸면 대본 전체를 다시 읽습니다. 음성 길이에 맞춰 장면 길이도 다시 정해집니다.</p></>}
      <Voices />
      <p className={ui.s} style={{marginTop: 10}}>{comma(view.letters)}자, 약 {Math.round(view.total)}초. 이 PC에서 만들어 비용이 없습니다.</p>
      <details className={part.box}><summary><b>목소리 조절</b> <span className={ui.s}>속도, 높낮이, 간격</span></summary><Adjust /></details>
      {any && <div style={{marginTop: 14}}><Button size="small" icon="cl" onClick={() => setChoosing(false)}>문장별 음성 보기</Button></div>}
    </div>
  );
  return (
    <div className={part.scroll}>
      <div className={part.row}><span><span className={ui.s}>선택한 목소리</span><br /><b>{nameOf(speaker)}</b></span><span className={ui.gap} /><Button size="small" icon="mic" onClick={() => setChoosing(true)}>목소리 변경</Button></div>
      <LineVoice key={takes?.take ?? 'none'} line={line} at={at} />
    </div>
  );
}

function Voices() {
  const t = useCurrent(), {voice} = t.project;
  return (
    <div role="radiogroup" aria-label="더빙 목소리" className={css.voices}>{VOICES.map((v) => (
      <div key={v.id} className={css.voice} role="radio" tabIndex={0} aria-checked={voice.speaker === v.id} aria-label={v.name} onClick={() => t.change({voice: {...voice, speaker: v.id}}, 0)} onKeyDown={(e) => { if (e.target === e.currentTarget && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); t.change({voice: {...voice, speaker: v.id}}, 0); } }}>
        <Listen src={`/api/voices/${v.id}`} label={v.name} /><span><b>{v.name}</b><br /><span className={ui.s}>{v.about}</span></span>
      </div>
    ))}</div>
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
  const t = useCurrent(), {data} = t, settings = useSettings().data, state = data.view.lines[at]!.voice, own = data.voice.lines.find((v) => v.line_id === line.id), {speed, pitch} = data.project.voice;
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
      <div className={part.row} style={{marginTop: 8}}>{busy ? <Spinner /> : <Button size="small" icon="redo" disabled={state !== 'ok' || t.running !== null || (own?.takes.length ?? 0) > 2} onClick={retake}>다시 읽기</Button>}<span className={ui.s}>최대 3개까지 만들어 고를 수 있습니다</span></div>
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

import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {choose, isList, ITEMS, NAMES, textOf, type Item} from '../../brief.ts';
import {LIMITS} from '../../look.ts';
import type {BriefPatch} from '../../schema.ts';
import {averageSeconds} from '../../style.ts';
import {useJoined, type ProjectData} from '../api.ts';
import {EmptyStrip, ProjectFrame} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {Bones, part} from '../parts.tsx';
import {useCurrent} from '../project.tsx';
import {takeItem} from '../want.ts';
import {Button, cx, Icon, IconButton, Notice, Spinner, toast, ui} from '../ui.tsx';
import css from './Brief.module.css';
import {isOwn} from './Alike.tsx';
import {Caution} from './Caution.tsx';
import {Warn} from './editing.tsx';
import {BriefSample} from './Sample.tsx';

type Saved = NonNullable<ProjectData['project']['brief']>;
type Told = {changed: Item[]; missed: Item[]; locked: Item[]; dropped: {item: Item; why: string}[]; say: string | null};
const names = (items: Item[]) => items.map((i) => `“${NAMES[i]}”`).join(', ');

/** 세부 정하기. 추천값이 채워져 있고, 그대로 두거나 바꾸거나 잠근다 */
export function Brief() {
  const t = useCurrent(), {project: {topic, brief, target_seconds}, view, research} = t.data, [told, setTold] = useState<Told | null>(null), busy = t.busy !== null, asking = t.busy?.startsWith('brief') ?? false, failed = t.trouble?.json.task === 'brief' ? t.trouble : null;
  const ask = async (json: {item?: Item; request?: string} = {}) => { setTold(null); const made = await t.help(json.item ? `brief-${json.item}` : json.request ? 'brief-words' : 'brief', {task: 'brief', ...json}); if (made?.brief) setTold(made.brief); return Boolean(made); };
  const locked = brief ? ITEMS.filter((i) => brief[i].locked) : [];
  return (
    <ProjectFrame plan={<EmptyStrip seconds={target_seconds} count={Math.round(target_seconds / averageSeconds(t.project))} />}>
      <div className={css.two}>
        <div className={part.work}><div className={css.items}>
          <div className={part.row}><h2 className={part.title}>{topic}</h2><Button size="small" onClick={() => t.go('topic')}>다른 주제</Button></div>
          <p className={ui.m}>{!brief ? (asking ? '이 주제에 맞는 시청자, 관점, 다룰 부분을 추천하고 있습니다. 보통 1분 안에 나옵니다.' : '이 주제로 만들 영상의 세부 항목을 추천받습니다.') : research.from !== null && !view.stale.research ? '잠그지 않은 항목은 조사한 내용에 맞게 추천했습니다.' : '추천값이 채워져 있습니다. 마음에 드는 것은 잠그고, 나머지만 다시 추천받을 수 있습니다.'}</p>
          {brief && <Caution />}
          {failed && <Notice tone="ask" icon="warn" title={failed.message}>{failed.next}<div style={{marginTop: 8}}><Button size="small" icon="again" disabled={busy} onClick={() => ask(failed.json as {item?: Item; request?: string})}>다시 요청</Button></div></Notice>}
          {brief && view.stale.brief && !asking && !failed && <Notice tone="ask" icon="warn" title="주제나 상세 내용이 바뀌었습니다">아래는 바뀌기 전에 받은 추천입니다.{locked.length > 0 && ` 잠근 항목 ${locked.length}개는 다시 추천받아도 그대로이니, 맞지 않으면 잠금을 풀어 주세요.`}<div style={{marginTop: 8}}><Button size="small" icon="again" disabled={busy || locked.length === ITEMS.length} onClick={() => ask()}>바뀐 내용으로 다시 추천</Button></div></Notice>}
          {brief ? ITEMS.map((item) => <Row key={item} item={item} brief={brief} waiting={asking && !brief[item].locked && (t.busy === 'brief' || t.busy === `brief-${item}` || view.stale.brief)} old={!view.stale.brief && brief.old.includes(item)} note={view.conflicts.find((c) => c.item === item)?.note} onAsk={() => ask({item})} />)
            : asking ? ITEMS.map((item) => <section key={item} className={css.item} aria-hidden="true"><h3>{NAMES[item]}</h3><Bones widths={['70%', '45%']} /></section>)
            : !failed && <div style={{marginTop: 16}}><Button look="primary" disabled={busy} onClick={() => ask()}>세부 항목 추천받기</Button><BriefSample /></div>}
        </div></div>
        <Side told={told} locked={locked.length} onAsk={ask} />
      </div>
    </ProjectFrame>
  );
}

function Row({item, brief, waiting, old, note, onAsk}: {item: Item; brief: Saved; waiting: boolean; /** 앞의 주제의 것이 남아 있다 */ old: boolean; note?: string; onAsk: () => void}) {
  const t = useCurrent(), at = brief[item], name = NAMES[item], list = isList(item), [text, setText] = useState<string | null>(null), latest = useRef<string | null>(null), saving = useRef(false), failed = useRef(false), joined = useJoined(), key = useRef(Symbol()).current, full = list && at.value.length >= LIMITS.parts;
  const set = (change: (now: Saved) => object) => t.editBrief((now) => ({[item]: change(now)}) as BriefPatch);
  const write = (next: string | null) => { latest.current = next; setText(next); if (next === null) { failed.current = false; t.report(key, 'saved'); } };
  /** 직접 적은 글을 넣고 잠근다. 여러 개를 두는 항목이면 뒤에 더한다 */
  const added = (now: Saved, own: string) => ({...choose(now[item], isList(item) ? [...now[item].value.filter((x) => x !== own), own].slice(-LIMITS.parts) : own, LIMITS.parts), by: 'user' as const, locked: true});
  const keep = async () => {
    const own = latest.current?.trim();
    if (!own) return write(null);
    // Enter 뒤에 칸을 떠나도 한 번만 보낸다
    if (saving.current) return;
    saving.current = true;
    t.report(key, 'saving');
    const ok = await set((now) => added(now, own));
    saving.current = false;
    failed.current = !ok;
    // 저장하지 못하면 쓰던 글을 그대로 둔다. 칸을 다시 떠나거나 작업실과 다시 이어지면 또 보낸다
    if (!ok) return t.report(key, 'failed');
    if (latest.current?.trim() === own) write(null); else t.report(key, 'saving');
    toast('직접 적은 항목은 저절로 잠깁니다', t.undo);
  };
  useEffect(() => { if (failed.current) void keep(); }, [joined]);
  // 쓰던 글이 있는 채로 창을 닫거나 화면을 떠나도 남긴다
  const leave = useRef(() => {});
  leave.current = () => { const own = latest.current?.trim(), {brief: now} = t.now().project; latest.current = null; if (own && now) t.leaveBrief({[item]: added(now, own)} as BriefPatch); };
  useEffect(() => { const now = () => leave.current(); addEventListener('pagehide', now); return () => { removeEventListener('pagehide', now); now(); t.report(key, 'saved'); }; }, []);
  // 구성 화면에서 “관점 직접 적기”를 누르고 왔다
  useEffect(() => { if (!at.locked && takeItem(item)) write(''); }, []);
  const onKey = (e: KeyboardEvent) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); void keep(); } if (e.key === 'Escape') write(null); };
  const own = list ? '직접 추가' : '직접 적기';
  return (
    <section className={css.item} aria-label={name} aria-busy={waiting}>
      <h3>{name}</h3>
      <div className={cx(waiting && css.waiting)}>
        {text !== null && <div className={part.row} style={{marginBottom: 8}}><input className={ui.input} autoFocus maxLength={LIMITS.brief} aria-label={`${name} ${own}`} placeholder={list ? '추가할 부분' : '직접 적기'} value={text} onChange={(e) => write(e.target.value)} onKeyDown={onKey} onBlur={keep} /><Button onMouseDown={(e) => e.preventDefault()} onClick={keep}>{list ? '추가' : '확인'}</Button></div>}
        {isList(item) ? <List item={item} brief={brief} set={set} /> : <Options item={item} brief={brief} set={set} />}
        {item === 'angle' && text === null && !isOwn(brief.angle) && <p className={css.why}>이 이야기를 왜 하나요? 내 생각을 한 줄로 적으면 다른 영상과 달라집니다. <Button size="small" icon="pen" disabled={waiting} onClick={() => write('')}>내 생각 적기</Button></p>}
        {old && <Warn><b>앞의 주제에서 정한 항목입니다.</b> {at.locked ? '잠겨 있어 새 주제에 맞게 바꾸지 않았습니다. 맞지 않으면 잠금을 풀고 다시 추천받아 주세요.' : '새 주제에 맞는 추천을 받지 못했습니다. 다시 추천받거나 직접 적어 주세요.'} <Button size="small" onClick={() => t.keepOld(item)}>그대로 쓰기</Button></Warn>}
        {note && <Warn><b>조사한 사실과 다릅니다.</b> {note} 잠근 항목이라 고치지 않았습니다.</Warn>}
      </div>
      <div className={css.tools}>
        {waiting ? <span className={css.spin}><Spinner /></span> : <IconButton icon="again" label={`${name} 다시 추천`} disabled={at.locked || t.busy !== null} onClick={onAsk} />}
        <IconButton icon="pen" label={`${name} ${own}`} disabled={full} onClick={() => write(list || at.by !== 'user' ? '' : textOf(at.value))} />
        <IconButton icon={at.locked ? 'lock' : 'unlock'} label={`${name} ${at.locked ? '잠금 풀기' : '잠그기'}`} aria-pressed={at.locked} className={at.locked ? css.locked : undefined} onClick={() => set((now) => ({locked: !now[item].locked}))} />
      </div>
    </section>
  );
}

type Set = (change: (now: Saved) => object) => Promise<boolean>;
function Options({item, brief, set}: {item: Exclude<Item, 'parts' | 'leave_out'>; brief: Saved; set: Set}) {
  const {value, options, locked} = brief[item], all = options.includes(value) ? options : [value, ...options];
  return <div className={css.options} role="radiogroup" aria-label={NAMES[item]}>{all.map((o) => <button key={o} type="button" role="radio" aria-checked={o === value} disabled={locked && o !== value} onClick={() => set((now) => choose(now[item], o, LIMITS.parts))}>{o}</button>)}</div>;
}
/** 다룰 부분과 뺄 부분. 추천한 것 가운데 뺀 것은 다시 넣을 수 있다 */
function List({item, brief, set}: {item: 'parts' | 'leave_out'; brief: Saved; set: Set}) {
  const {value, options, locked} = brief[item], order = item === 'parts', off = options.filter((o) => !value.includes(o)), change = (to: (now: string[]) => string[]) => set((now) => choose(now[item], to(now[item].value), LIMITS.parts));
  const up = (x: string) => change((now) => { const n = now.indexOf(x); return n < 1 ? now : now.toSpliced(n - 1, 2, x, now[n - 1]!); });
  return (
    <>
      <ol className={css.chosen}>
        {value.map((x, n) => <li key={x}>{order && <b>{n + 1}</b>}<span>{x}</span>{order && <button type="button" aria-label={`${x} 위로`} title="앞으로" disabled={!n} onClick={() => up(x)}><Icon name="up" /></button>}<button type="button" aria-label={`${x} 빼기`} title="빼기" disabled={order && value.length < 2} onClick={() => change((now) => now.filter((y) => y !== x))}><Icon name="x" /></button></li>)}
        {!value.length && <li className={css.none}>없음</li>}
      </ol>
      {off.length > 0 && !locked && <div className={css.options} style={{marginTop: 6}}>{off.map((x) => <button key={x} type="button" aria-label={`${x} 다시 넣기`} disabled={value.length >= LIMITS.parts} onClick={() => change((now) => [...now, x])}><Icon name="plus" />{x}</button>)}</div>}
    </>
  );
}

function Side({told, locked, onAsk}: {told: Told | null; locked: number; onAsk: (json?: {request?: string}) => Promise<boolean>}) {
  const t = useCurrent(), {research, view, project: {brief}} = t.data, [words, setWords] = useState(''), busy = t.busy !== null, all = locked === ITEMS.length, known = research.directions.length > 0 && !view.stale.research;
  const send = async () => { const request = words.trim(); if (request && !busy && await onAsk({request})) setWords(''); };
  const start = async () => { if (await t.run('research')) t.go('directions'); };
  return (
    <aside className={cx(part.pane, part.right)}>
      <div className={part.head}><h2>정한 내용으로 진행</h2></div>
      <MonitorSlot />
      <div className={part.scroll}>
        <h3 className={ui.label}>말로 고치기</h3>
        <textarea className={ui.input} rows={2} maxLength={LIMITS.request} aria-label="말로 고치기" placeholder="예: 규칙이 생긴 과정을 더 자세히" value={words} onChange={(e) => setWords(e.target.value)} />
        <div className={part.row} style={{marginTop: 8}}><Button disabled={!words.trim() || busy || !brief || all} onClick={send}>AI에게 요청</Button>{t.busy === 'brief-words' && <Spinner />}</div>
        {told && <div className={css.told} role="status">
          <p>{told.say ?? (told.changed.length ? `${told.changed.length === ITEMS.length - locked ? '잠그지 않은 항목을 모두' : `${names(told.changed)} 항목을`} 다시 추천했습니다.` : told.locked.length || told.missed.length || told.dropped.length ? '바뀐 항목이 없습니다.' : '바꿀 항목을 찾지 못했습니다. “다룰 부분에 규칙이 생긴 과정을 넣어 줘”처럼 항목 이름을 넣어 다시 요청해 주세요.')}</p>
          {told.dropped.map(({item, why}) => <Warn key={item}>“{NAMES[item]}” 항목의 추천은 {why} 쓰지 않았습니다. 다시 추천받거나 직접 적어 주세요.</Warn>)}
          {told.locked.length > 0 && <Warn>{names(told.locked)} 항목은 잠겨 있어 바꾸지 않았습니다.</Warn>}
          {told.missed.length > 0 && <Warn>{names(told.missed)} 항목은 기다리는 사이 직접 바꾸어 AI의 추천을 쓰지 않았습니다.</Warn>}
          {told.missed.length === 1 && !brief?.[told.missed[0]!].locked && <Button size="small" icon="again" disabled={busy} onClick={() => onAsk({item: told.missed[0]} as object)}>다시 요청</Button>}
        </div>}
        <div className={part.box}>
          <h3>다시 추천</h3>
          <p className={ui.s} style={{margin: '4px 0 8px'}}>{locked ? `잠근 항목 ${locked}개는 바뀌지 않습니다.` : '마음에 드는 항목은 먼저 잠가 주세요.'}</p>
          <Button icon="again" disabled={busy || !brief || all} onClick={() => onAsk()}>잠그지 않은 항목 모두 다시 추천</Button>
        </div>
        <div className={part.box}>
          <h3>다음 단계에서</h3>
          <ul className={css.next}><li>잠그지 않은 항목은 조사한 내용에 맞게 다시 추천합니다.</li><li>잠근 항목이 조사한 사실과 다르면 고치지 않고 알려 드립니다.</li><li>“다룰 부분”은 구성의 구간이 됩니다.</li><li>“말투와 분위기”는 대본과 자료 찾기에 함께 쓰입니다.</li></ul>
        </div>
      </div>
      <div className={part.foot}>{known ? <Button look="primary" size="large" className={css.start} onClick={() => t.go('directions')}>이야기 방향 보기</Button>
        : <Button look="primary" size="large" className={css.start} disabled={!brief || busy || t.running !== null} onClick={start}>{research.from !== null && view.stale.research ? '바뀐 내용으로 다시 조사' : '이대로 자료 조사 시작'}</Button>}</div>
    </aside>
  );
}

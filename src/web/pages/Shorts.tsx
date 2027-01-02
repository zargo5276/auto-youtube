import {useQuery} from '@tanstack/react-query';
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Link, useLocation} from 'wouter';
import {cropRisk, guessSeconds, idsIn, looseIn, replaced, shareWords, spanOf, warningsOf, type Loose, type NewLine, type Range} from '../../shorts.ts';
import {songIn} from '../../sound.ts';
import {LIMITS} from '../../look.ts';
import {act, client, read, server} from '../api.ts';
import {ProjectFrame} from '../frame.tsx';
import {usePlayKeys} from '../keys.tsx';
import {AiNote, part, Radio} from '../parts.tsx';
import {stage, useFilm, useStage} from '../player.tsx';
import {useCurrent, type Line} from '../project.tsx';
import {FilmStrip} from '../timeline.tsx';
import {Button, clock, cx, Notice, Spinner, toast, ui} from '../ui.tsx';
import css from './Shorts.module.css';

/** 완성한 롱폼에서 쇼츠로 만들 구간을 고르고, 첫 문장과 끝 문장을 정해 새 영상으로 만든다. 이 화면은 원본을 고치지 않는다 */

const PORTRAIT = {side: 'portrait'} as const;
/** 대본이 바뀌면 앞의 대본으로 받아 둔 제안을 쓰지 않는다 */
const keyOf = (p: string, lines: string) => ['shorts', p, lines];
type Suggested = Awaited<ReturnType<typeof load>>;
const load = (p: string) => read(server.projects[':p'].shorts.$get({param: {p}}));
type End = Suggested['ends'][string]['first'][number];

export function Shorts() {
  const t = useCurrent(), {data} = t, {script, view, edit, scenes, media} = data, {lines} = script, [, visit] = useLocation(), key = keyOf(t.id, view.prints.lines), {data: got} = useQuery({queryKey: key, queryFn: () => load(t.id)});
  const [range, setRange] = useState<Range | null>(null), [picking, setPicking] = useState<'from' | 'to' | null>(null), [first, setFirst] = useState<End | null>(null), [last, setLast] = useState<End | null>(null), [title, setTitle] = useState<string | null>(null), [busy, setBusy] = useState<'suggest' | 'ends' | 'make' | null>(null);
  const props = useFilm(data, PORTRAIT), {control, stage: picture, fonts} = useStage(props), list = useRef<HTMLOListElement>(null);
  const span = range && spanOf(view.lines, range), option = got?.options.find((o) => o.from === range?.from && o.to === range.to) ?? null, ends = range ? got?.ends[`${range.from}-${range.to}`] ?? null : null, off = busy !== null || t.running !== null;

  /** 구간이 달라지면 그 구간에 맞춰 쓴 문장은 더 맞지 않는다 */
  const choose = ({from, to}: Range, move = false) => {
    const next = {from, to};
    setRange(next); setFirst(null); setLast(null); setPicking(null);
    const s = spanOf(view.lines, next);
    if (s) control.seek(s.start);
    if (move) requestAnimationFrame(() => list.current?.querySelector(`[data-line="${next.from}"]`)?.scrollIntoView({block: 'start'}));
  };
  const step = (side: 'from' | 'to', by: -1 | 1) => { if (span && range) { const to = lines[(side === 'from' ? span.first : span.last) + by]; if (to) choose({...range, [side]: to.id}); } };
  const pick = (id: string) => { if (picking === 'from') { setRange({from: id, to: id}); setFirst(null); setLast(null); setPicking('to'); } else if (range && picking === 'to') choose(idsIn(lines, {from: range.from, to: id}).length ? {from: range.from, to: id} : {from: id, to: range.from}); };
  // 처음 제안을 받으면 맨 앞의 것을 골라 둔다
  const opened = useRef(false);
  useEffect(() => { const best = got?.options[0]; if (best && !opened.current && fonts) { opened.current = true; choose(best, true); } }, [got, fonts]);

  const put = (next: Suggested | undefined) => { if (next) client.setQueryData(key, next); return next; };
  const suggest = async (again: boolean) => { setBusy('suggest'); const made = put(await act(server.projects[':p'].shorts.suggest.$post({param: {p: t.id}, json: {again}}))); setBusy(null); if (made?.options[0]) { opened.current = true; setTitle(null); choose(made.options[0], true); } };
  const write = async (again: boolean) => { if (!range) return; setBusy('ends'); setFirst(null); setLast(null); put(await act(server.projects[':p'].shorts.ends.$post({param: {p: t.id}, json: {...range, again}}))); setBusy(null); };

  const said = useMemo(() => lines.map((l, i) => ({text: l.text, seconds: view.lines[i]!.seconds})), [lines, view.lines]);
  /** 새 문장은 아직 읽지 않아 길이가 어림값이다 */
  const extra = !span ? 0 : ([[first, span.first], [last, span.last]] as const).reduce((n, [line, at]) => n + (line ? guessSeconds(line.text, said) - said[at]!.seconds : 0), 0), seconds = (span?.seconds ?? 0) + extra, ids = range ? idsIn(lines, range) : [], own = lines.filter((l) => ids.includes(l.id));
  const music = own.some((l) => songIn(edit.music, l.section_id) !== null), warnings = span && got ? warningsOf({seconds, music, lines: ids, made: got.made}) : [], stop = warnings.some((w) => w.level === 'stop');
  const now = own.map((l, i) => ({id: l.id, text: (i === 0 && first?.text) || (i === own.length - 1 && last?.text) || l.text})), plain = looseIn(now, first !== null), loose: Loose[] = [...plain, ...(ends?.loose ?? []).filter((x) => !plain.some((p) => p.id === x.id) && now.some((l) => l.id === x.id && l.text.includes(x.words)))];
  const mine = scenes.scenes.filter((s) => ids.includes(s.line_id)), swaps = [...(first && own[0] ? [{was: own[0], line: first}] : []), ...(last && own.length > 1 ? [{was: own.at(-1)!, line: last}] : [])];
  // 새 문장의 장면은 화면이 맞는지 모두 다시 본다
  const redo = swaps.reduce((n, {was, line}) => n + shareWords(line.text, mine.filter((s) => s.line_id === was.id).map((s) => s.text)).length, 0), facts = swaps.filter(({was, line}) => replaced(was, line).kind === 'fact').length;
  const check = redo + mine.filter((s, i, all) => !swaps.some((x) => x.was.id === s.line_id) && view.board.some((b) => b.id === s.id) && all[i - 1]?.pick !== s.pick && cropRisk(media.media.find((m) => m.id === s.pick), s)).length, changed = swaps.length;
  const name = title ?? option?.title ?? data.project.title;

  const sent = (line: End | null): NewLine | null => line && {text: line.text, kind: line.kind, source_ids: line.source_ids};
  const make = async () => {
    if (!range) return;
    setBusy('make');
    control.pause();
    const made = await act(server.projects[':p'].shorts.$post({param: {p: t.id}, json: {...range, seen: view.prints.lines, title: name.trim() || null, question: option?.question ?? null, first: sent(first), last: sent(last)}}));
    setBusy(null);
    if (!made) return;
    void client.invalidateQueries({queryKey: ['shorts', t.id]});
    toast(made.changed ? `새 영상으로 저장했습니다. 새 문장 ${made.changed}개를 ${made.facts ? '확인하고 ' : ''}더빙해 주세요` : made.check ? `새 영상으로 저장했습니다. 화면을 확인할 장면이 ${made.check}개 있습니다` : '새 영상으로 저장했습니다. 원본은 그대로 있습니다');
    visit(`/p/${made.id}/${made.page}`);
  };
  /** 고른 구간만 재생한다 */
  const play = () => { if (control.playing) control.pause(); else if (span) { const at = control.now(); control.play(at > span.start + 0.05 && at < span.end - 0.2 ? at : span.start, span.end); } else control.toggle(); };
  usePlayKeys({...control, toggle: play}, { Escape: () => t.go('done')});

  return (
    <ProjectFrame action={<Button look="primary" icon="port" disabled={off || !span || span.count < 2 || stop || picking !== null} onClick={make}>{busy === 'make' ? '저장하는 중' : '이 구간으로 만들기'}</Button>}
      strip={<FilmStrip {...{props, fonts}} control={{...control, toggle: play}} range={picking === null ? span : null} at={view.board.find((b) => b.line_id === range?.from)?.id} onPick={(id) => { const row = view.board.find((b) => b.id === id); if (row) control.seek(row.start); }} />}>
      <div className={css.shorts}>
        <aside className={cx(part.pane, part.left)}>
          <div className={part.head}><Button size="small" icon="cl" onClick={() => t.go('done')}>완성 화면</Button><h2>쇼츠로 만들 구간</h2></div>
          <div className={part.scroll}>
            {got && !got.options.length && busy !== 'suggest' && <><p>그것만 봐도 이해되고 궁금증과 답이 함께 있는 곳을 AI가 골라 줍니다. 직접 골라도 됩니다.</p><div style={{margin: '12px 0 4px'}}><Button look="primary" icon="search" disabled={off} onClick={() => suggest(false)}>구간 제안받기</Button></div></>}
            {busy === 'suggest' && <p className={part.row}><Spinner />대본을 읽고 구간을 고르고 있습니다</p>}
            {got && got.options.length > 0 && <div role="radiogroup" aria-label="제안한 구간">{got.options.map((o) => { const s = spanOf(view.lines, o); return s && (
              <Radio key={o.from + o.to} checked={o === option && picking === null} disabled={off} onPick={() => { setTitle(null); choose(o, true); }}><b>{o.title}</b><small>{clock(s.start)}부터 {Math.round(s.seconds)}초</small><span>{o.why}</span></Radio>
            ); })}</div>}
            {got?.note && <p className={ui.s} style={{marginTop: 8}}>{got.note}</p>}
            <div className={css.more}>{got && got.options.length > 0 && <Button size="small" icon="again" disabled={off} onClick={() => suggest(true)}>다른 구간 제안받기</Button>}<Button size="small" icon="cut" look={picking ? 'on' : undefined} disabled={off} onClick={() => { control.pause(); setPicking(picking ? null : 'from'); }}>직접 고르기</Button></div>
            {got && got.made.length > 0 && <div className={part.box}><h3>이 영상으로 만든 쇼츠</h3><ul className={css.made}>{got.made.map((m) => <li key={m.id}><Link href={`/p/${m.id}/open`}>{m.title}</Link></li>)}</ul></div>}
          </div>
        </aside>

        <section className={cx(part.work, css.middle)} aria-label="대사">
          <div className={css.bar}>
            {picking ? <b role="status">{picking === 'from' ? '시작할 문장을 눌러 주세요' : '끝낼 문장을 눌러 주세요'}</b>
              : span ? <><b className={css.length}>{changed > 0 && '약 '}{Math.round(seconds)}초</b><span className={ui.s}>문장 {span.count}개, 권장 {LIMITS.shorts.join('~')}초</span><span className={ui.gap} />
                <span className={css.steps} role="group" aria-label="시작"><span className={ui.s}>시작</span><Button size="small" disabled={off || span.first === 0} aria-label="앞 문장 더하기" onClick={() => step('from', -1)}>더하기</Button><Button size="small" disabled={off || span.count <= 2} aria-label="첫 문장 빼기" onClick={() => step('from', 1)}>빼기</Button></span>
                <span className={css.steps} role="group" aria-label="끝"><span className={ui.s}>끝</span><Button size="small" disabled={off || span.last === lines.length - 1} aria-label="뒤 문장 더하기" onClick={() => step('to', 1)}>더하기</Button><Button size="small" disabled={off || span.count <= 2} aria-label="끝 문장 빼기" onClick={() => step('to', -1)}>빼기</Button></span></>
              : <span className={ui.m}>왼쪽에서 구간을 고르면 여기에 표시됩니다</span>}
          </div>
          <ol ref={list} className={cx(css.lines, picking && css.picking)}>{lines.map((l, i) => {
            const inside = ids.includes(l.id), edge = !picking && span && span.count > 1 ? (i === span.first ? 'first' : i === span.last ? 'last' : null) : null, mark = inside && !picking ? loose.find((x) => x.id === l.id) : undefined, chosen = edge === 'first' ? first : edge === 'last' ? last : null;
            const body = <><time>{clock(view.lines[i]!.start)}</time><span className={cx(chosen && css.was)}><Said text={l.text} mark={chosen ? undefined : mark} /></span></>;
            return (
              <li key={l.id} data-line={l.id} className={inside ? css.in : undefined}>
                {picking ? <button type="button" onClick={() => pick(l.id)}>{body}</button> : <div>{body}</div>}
                {mark && !chosen && <p className={css.why}>“{mark.words}”: {mark.why}</p>}
                {edge && <Choice {...{edge, line: l, ends, chosen, mark: chosen ? mark : undefined}} disabled={off} onPick={edge === 'first' ? setFirst : setLast} />}
                {edge === 'first' && <div className={css.ask}>{busy === 'ends' ? <span className={part.row}><Spinner told />첫 문장과 끝 문장을 쓰고 있습니다</span> : <Button size="small" icon="pen" disabled={off} onClick={() => write(ends !== null)}>{ends ? '새 문장 다시 제안받기' : '첫 문장과 끝 문장 제안받기'}</Button>}</div>}
              </li>
            );
          })}</ol>
        </section>

        <aside className={cx(part.pane, part.right, css.side)}>
          <section data-sheet="" className={stage.stage} aria-label="세로 미리보기"><div className={stage.bar}><b>세로 화면</b><span className={ui.gap} />{span && <span className={stage.quiet}>고른 구간만 재생됩니다</span>}</div>{picture}</section>
          <div className={part.scroll}>
            <label className={part.field} style={{marginTop: 0}}><b>쇼츠 제목</b><input className={ui.input} value={name} maxLength={100} disabled={!span} onChange={(e) => setTitle(e.target.value)} /></label>
            {span && warnings.length > 0 && <div className={css.warnings}>{warnings.map((w) => <Notice key={w.title} tone={w.level === 'stop' ? 'bad' : w.level === 'ask' ? 'ask' : undefined} icon={w.level === 'note' ? 'info' : 'warn'} title={w.title}>{w.text}</Notice>)}</div>}
            {span && <p className={css.after}>{after(changed, facts, check)}</p>}
          </div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

/** 만든 뒤에 할 일을 미리 알린다 */
function after(changed: number, facts: number, check: number): ReactNode {
  const todo = [facts && `새 문장 ${facts}개의 사실 확인`, changed && `새 문장 ${changed}개의 더빙`, check && `장면 ${check}개의 화면 확인`].filter(Boolean);
  return <>원본은 그대로 두고 새 영상으로 저장합니다. {todo.length ? <>만든 뒤 할 일은 <b>{todo.join(', ')}</b>입니다.{changed > 0 && ' 미리보기에서는 지금 문장이 들립니다.'}</> : '음성과 자료를 그대로 쓰므로 바로 미리보기로 갈 수 있습니다.'}</>;
}

const Said = ({text, mark}: {text: string; mark?: Loose}) => { const at = mark ? text.indexOf(mark.words) : -1; return at < 0 ? <>{text}</> : <>{text.slice(0, at)}<mark>{mark!.words}</mark>{text.slice(at + mark!.words.length)}</>; };

/** 지금 문장과 새 문장을 나란히 놓고 고른다. 고르지 않으면 지금 문장 그대로다 */
function Choice({edge, line, ends, chosen, mark, disabled, onPick}: {edge: 'first' | 'last'; line: Line; ends: Suggested['ends'][string] | null; chosen: End | null; mark?: Loose; disabled: boolean; onPick: (line: End | null) => void}) {
  const {data: {research}} = useCurrent(), options = ends?.[edge] ?? [], name = edge === 'first' ? '첫 문장' : '끝 문장';
  if (!ends) return null;
  if (!options.length) return <p className={css.why}>원본의 근거에 맞는 새 {name}을 받지 못했습니다. 지금 문장을 그대로 씁니다.</p>;
  return (
    <div className={css.choice} role="radiogroup" aria-label={name}>
      <p className={part.row}><b>{name}</b><AiNote>원본 대본과 근거를 바탕으로 작성</AiNote></p>
      <Radio checked={chosen === null} disabled={disabled} onPick={() => onPick(null)}>{line.text}<small>지금 문장 그대로</small></Radio>
      {options.map((o) => { const cards = research.materials.filter((m) => o.source_ids.includes(m.id)); return (
        <Radio key={o.text} checked={chosen?.text === o.text} disabled={disabled} onPick={() => onPick(o)}>{chosen?.text === o.text ? <Said text={o.text} mark={mark} /> : o.text}<small>{o.why}{cards.length > 0 && ` 근거: ${[...new Set(cards.map((c) => c.publisher))].join(', ')}`}</small></Radio>
      ); })}
    </div>
  );
}

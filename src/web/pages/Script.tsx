import {useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react';
import {act, read, server} from '../api.ts';
import {mediaOf} from '../board.tsx';
import {ProjectFrame, Strip, type Clip} from '../frame.tsx';
import {isCalm} from '../media.ts';
import {Later, useUsual} from '../later.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {AiNote, Ask, Bones, Planned, part, plannedText, Radio, SourceDialog, Tabs, Thumb, Todo, useDraft} from '../parts.tsx';
import {useCurrent, type Line, type SentLine, type Tools} from '../project.tsx';
import {Button, clock, comma, cx, Icon, Notice, Spinner, toast, ui, type IconName} from '../ui.tsx';
import {Caution} from './Caution.tsx';
import {Dub, DubFoot, startDub} from './Dub.tsx';
import {FactOf, FactsDialog} from './Facts.tsx';
import css from './Script.module.css';

type Tab = 'why' | 'ai' | 'template' | 'voice';
type Suggestion = {line: string; job: HelpJob; request?: string; options: {text: string; source_ids: string[]}[]; pick: number | null; note: string | null};
type HelpJob = 'rewrite' | 'shorter' | 'longer' | 'easier' | 'tone' | 'free' | 'hooks' | 'continue';

/** 구간마다 문장을 묶는다. 구성을 다시 만들어 없어진 구간의 문장도 보인다 */
function groupsOf({script, view}: Tools['data']) {
  const groups: {id: string; name: string; start: number; seconds: number; lines: {line: Line; at: number}[]}[] = [];
  script.lines.forEach((line, at) => {
    const v = view.lines[at]!;
    if (groups.at(-1)?.id !== line.section_id) groups.push({id: line.section_id, name: script.sections.find((s) => s.id === line.section_id)?.name ?? '이전 구성의 구간', start: v.start, seconds: 0, lines: []});
    const group = groups.at(-1)!;
    group.lines.push({line, at});
    group.seconds = (view.lines[at + 1]?.start ?? view.total) - group.start;
  });
  return groups;
}

export function Script() {
  const t = useCurrent(), {script, view, scenes, reviews} = t.data, writing = t.running === 'script', dubbing = t.running === 'dub';
  const [picked, setPicked] = useState<string | null>(null), [tabState, setTab] = useState<Tab>('why'), [suggestion, setSuggestion] = useState<Suggestion | null>(null), [plain, setPlain] = useState(false), [facts, setFacts] = useState(false);
  /** 마우스로 고른 문장에만 밑줄을 긋는 움직임을 준다. 방향키로 빠르게 넘길 때는 바로 보인다 */
  const [drawn, setDrawn] = useState(false), /** AI가 바꾼 문장. 바뀐 낱말을 잠깐 칠해 둔다 */ [changed, setChanged] = useState<{line: string; before: string} | null>(null);
  useEffect(() => { if (!changed || isCalm()) return; const timer = setTimeout(() => setChanged(null), 2600); return () => clearTimeout(timer); }, [changed]);
  const tab = dubbing ? 'voice' : tabState, at = Math.max(0, script.lines.findIndex((l) => l.id === picked)), line = script.lines[at], groups = groupsOf(t.data);
  const plannedOf = (id: string) => { const s = scenes.scenes.find((x) => x.line_id === id); return plannedText(s?.draw?.kind, s?.media === 'clip'); };
  const plan = !script.lines.length ? <Waiting /> : <Strip total={view.total || t.project.target_seconds} at={line?.id} onPick={writing ? undefined : (id) => pick(id)}
    sections={groups.map((g, i) => ({id: `${g.id}${i}`, name: g.name, start: g.start, seconds: g.seconds}))}
    clips={script.lines.map((l, i): Clip => ({id: l.id, start: view.lines[i]!.start, seconds: view.lines[i]!.seconds, label: l.text, text: plannedOf(l.id)}))} />;
  if (writing || !line) return <ProjectFrame plan={plan} action={<Button look="primary" disabled>더빙하기</Button>}><Writing groups={groups} /></ProjectFrame>;

  function pick(id: string, next?: Tab) {
    setPicked(id);
    if (next) setTab(next);
    document.getElementById(`line-${id}`)?.scrollIntoView({block: 'nearest'});
  }
  /** 다음으로 볼 문장. 고칠 문장이 먼저다 */
  const goNext = (needs: (string | null)[], skip?: string) => {
    const all = view.lines.map((l, i) => ({...l, i})).filter((l) => l.id !== skip && needs.includes(l.need)), next = all.find((l) => l.i > at) ?? all[0];
    if (next) pick(next.id, 'why'); else setTab('why');
    return Boolean(next);
  };
  const {source, fix, check} = view.left, stale = view.lines.filter((l) => l.voice === 'stale').length, none = view.lines.some((l) => l.voice === 'none');
  const action = dubbing || view.dubbed && !source && !fix && !check ? <Button look="primary" disabled={dubbing || !view.confirmed} onClick={() => t.go('ask')}>자료 요청</Button>
    : source + fix ? <Button look="warn" icon="warn" onClick={() => goNext(['source', 'fix'])}>수정할 문장 보기</Button>
    : t.running === 'facts' ? <Button icon="search" onClick={() => setFacts(true)}>사실 확인 중</Button>
    : check ? <Button look="warn" icon="flag" onClick={() => setFacts(true)}>확인할 문장 {check}개 보기</Button>
    : stale && !none ? <Button look="warn" icon="mic" disabled={t.running !== null} onClick={() => startDub(t).then(() => setTab('voice'))}>{stale === view.lines.length ? '전체 다시 더빙' : `음성 다시 만들기 ${stale}개`}</Button>
    : tab === 'voice' ? <Button look="primary" icon="mic" disabled={t.running !== null} onClick={() => startDub(t)}>전체 더빙</Button>
    : <Button look="primary" icon="mic" onClick={() => setTab('voice')}>더빙 목소리 선택</Button>;

  return (
    <ProjectFrame plan={plan} at={view.board.find((b) => b.line_id === line.id)?.id} onPick={(id) => pick(view.board.find((b) => b.id === id)!.line_id)} action={action}>
      <div className={cx(css.three, drawn && css.draws)} onPointerDown={() => setDrawn(true)} onKeyDown={() => setDrawn(false)}>
        <nav className={cx(part.pane, part.left)} aria-label="구간">
          <div className={part.head}><h2>구간</h2></div>
          <div className={part.scroll} style={{padding: '10px 8px'}}>{groups.map((g, i) => {
            const left = g.lines.filter((l) => view.lines[l.at]!.need), bad = left.some((l) => view.lines[l.at]!.need !== 'check');
            return <button key={`${g.id}${i}`} type="button" className={css.section} aria-current={g.lines.some((l) => l.line.id === line.id)} onClick={() => pick(g.lines[0]!.line.id)}><b>{g.name}</b><span>{view.guess && '예상 '}{clock(g.start)}, {g.lines.length}문장{left.length > 0 && <span className={bad ? css.wrong : undefined}>{bad ? '고칠' : '확인할'} 문장 {left.length}개</span>}</span></button>;
          })}</div>
          <div className={cx(part.foot, ui.s)} style={{display: 'block'}}>{script.lines.length}문장, {view.guess && '약 '}{clock(view.total)}<br />{comma(view.letters)}자</div>
        </nav>
        <div className={part.work}><div className={cx(css.page, plain && css.plain)}>
          <input className={cx(part.bare, css.title)} aria-label="제목" maxLength={100} value={t.project.title} onChange={(e) => t.change({title: e.target.value})} onBlur={t.keepTitle} />
          <div className={css.about}>{t.project.pasted ? <AiNote><Icon name="copy" size={14} />직접 붙여넣은 대본</AiNote> : <AiNote>구성과 조사한 근거를 바탕으로 AI가 작성</AiNote>}<span className={ui.s}>{view.guess ? '시각은 예상이며 더빙하면 확정됩니다' : '더빙한 음성에 맞춘 시각입니다'}</span><span className={ui.gap} /><Button size="small" icon="list" onClick={() => setFacts(true)}>사실 확인 목록</Button><label className={cx(part.row, ui.s)}>글만 보기<input type="checkbox" className={part.switch} checked={plain} onChange={(e) => setPlain(e.target.checked)} /></label></div>
          {t.project.pasted && <Caution className={css.caution} />}
          {groups.map((g, i) => <div key={`${g.id}${i}`}><h3 className={css.part}>{g.name}</h3>{g.lines.map(({line: l, at: n}) => {
            const {start, need, voice} = view.lines[n]!, scene = scenes.scenes.filter((s) => s.line_id === l.id)[0], row = view.board.find((b) => b.line_id === l.id), picked = row && mediaOf(t.data, row).picked;
            return (
              <div key={l.id} id={`line-${l.id}`} className={cx(css.line, l.id === line.id && css.on)} onClick={() => { if (l.id !== line.id) pick(l.id); }}>
                <i>{clock(start)}</i>
                <div><Sentence line={l} number={n + 1} need={need} before={changed?.line === l.id ? changed.before : undefined} onFocus={() => pick(l.id)} />
                  <div className={css.state}>
                    {need === 'source' || need === 'fix' ? <span className={cx(ui.tag, ui.tagBad)}><Icon name="warn" />{need === 'source' ? '근거 필요' : '수정 필요'}</span> : <Checked need={need === 'check'} done={Boolean(l.checked) && l.source_ids.length > 0} onOpen={() => pick(l.id, 'why')} />}
                    <Button look="ghost" size="small" className={css.hover} onClick={() => pick(l.id, 'ai')}>AI로 수정</Button>
                    {voice === 'stale' && !dubbing && <span className={cx(ui.tag, ui.tagAsk)}>음성 다시 만들기 필요</span>}
                  </div></div>
                <span className={css.shows} title={scene?.shows}>{picked ? <Thumb of={picked} bare /> : <Planned method={scene?.draw?.kind} clip={scene?.media === 'clip'} />}<span className={picked ? css.only : undefined} title={scene?.shows}>{scene?.shows ?? g.name}</span></span>
              </div>
            );
          })}</div>)}
        </div></div>
        <aside className={cx(part.pane, part.right)}>
          <Tabs value={tab} onChange={setTab} options={[{value: 'why', text: '근거', icon: 'link'}, {value: 'ai', text: 'AI 도움'}, {value: 'template', text: '템플릿', icon: 'list'}, {value: 'voice', text: '더빙', icon: 'mic'}]} />
          <MonitorSlot />
          {tab === 'why' && <Why key={line.id} line={line} number={at + 1} issues={reviews.script?.issues ?? []} toAi={() => setTab('ai')} onChecked={goNext} />}
          {tab === 'ai' && <Help line={line} at={at} suggestion={suggestion} setSuggestion={setSuggestion} pick={pick} onChanged={(id, before) => setChanged({line: id, before})} />}
          {tab === 'template' && <Template />}
          {tab === 'voice' && <><Dub key={line.id} line={line} at={at} /><DubFoot /></>}
        </aside>
      </div>
      {facts && <FactsDialog onClose={() => setFacts(false)} onOpen={(id) => { setFacts(false); pick(id, 'why'); }} />}
    </ProjectFrame>
  );
}

/* ───────── 문장 ───────── */

const setLine = (t: Tools, id: string, patch: Partial<SentLine>) => t.editLines((all) => all.map((l) => (l.id === id ? {...l, ...patch} : l)));

/** 견주어 볼 숫자: 12,000이나 “두 시간”처럼 적은 것 */
const NUMBER = /(\d[\d,.]*\d|\d|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|수십|수백) ?(?:시간|분|초|명|개|번|살|달|해|마리|장|대|척|조각|입|사람|배|주))/;

/** 바로 고치는 문장. 모두 지우면 문장을 없앤다. 쓰지 않을 때만 숫자에 표시를 한다 */
function Sentence({line, number, need, before, onFocus}: {line: Line; number: number; need: string | null; /** AI가 바꾸기 전의 문장 */ before?: string; onFocus: () => void}) {
  const t = useCurrent(), ref = useRef<HTMLSpanElement>(null), [focus, setFocus] = useState(false);
  const {text, change, flush} = useDraft(line.text, async (next) => {
    const clean = next.replace(/\s+/g, ' ').trim();
    if (clean) return setLine(t, line.id, {text: clean});
    if (document.activeElement === ref.current) return false; // 아직 쓰는 중이다
    if (t.data.script.lines.length < 2) { toast('마지막 남은 문장은 지울 수 없습니다'); return true; }
    if (await t.editLines((all) => all.filter((l) => l.id !== line.id))) toast('문장을 지웠습니다', t.undo);
    return true;
  }, (next) => { if (next.trim()) t.leaveLine(line.id, next); });
  useEffect(() => {
    const el = ref.current;
    if (!el || focus) return;
    if (before !== undefined) {
      const old = new Set(before.split(/\s+/));
      el.replaceChildren(...text.split(/(\s+)/).map((word) => { if (!word.trim() || old.has(word)) return document.createTextNode(word); const node = document.createElement('mark'); node.className = css.added!; node.textContent = word; return node; }));
      return;
    }
    // 근거가 있는 문장의 숫자에는 고른 동안에만 밑줄이 보인다
    const mark = need === 'source' ? css.bad : need === 'check' ? css.ask : line.source_ids.length ? css.pair : null;
    el.replaceChildren(...(mark ? text.split(NUMBER) : [text]).map((x, i) => {
      if (!mark || i % 2 === 0) return document.createTextNode(x);
      const node = document.createElement('mark');
      node.className = mark;
      node.textContent = x;
      return node;
    }));
  }, [text, need, focus, before, line.source_ids.length]);
  return (
    <span ref={ref} className={css.text} contentEditable="plaintext-only" suppressContentEditableWarning spellCheck={false} role="textbox" tabIndex={0} aria-label={`${number}번 문장`}
      onFocus={() => { setFocus(true); onFocus(); }} onBlur={() => { setFocus(false); void flush(); }} onInput={(e) => change(e.currentTarget.textContent ?? '')}
      onKeyDown={(e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }} />
  );
}

/** 확인할 문장의 표시. 확인을 마치면 그 자리에서 깃발이 체크로 바뀐다 */
function Checked({need, done, onOpen}: {need: boolean; done: boolean; onOpen: () => void}) {
  const was = useRef(need), turned = was.current && !need;
  if (need) return <button type="button" className={css.need} onClick={onOpen}><Icon name="flag" />확인 필요</button>;
  return done ? <span className={cx(css.sure, turned && css.turned)}><Icon name="check" /><i>확인 완료</i></span> : null;
}

/* ───────── 근거 ───────── */

/** 근거를 고른 문장의 높이에 맞춘다. 아래로 넘치면 넘치지 않는 데까지만 내린다 */
function useBeside(line: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!, pane = el.parentElement!, row = document.getElementById(`line-${line}`), sheet = row?.closest(`.${part.work}`);
    if (!row || !sheet) return;
    const place = () => { const room = pane.clientHeight - el.offsetHeight - 32; el.style.translate = `0 ${Math.round(Math.max(0, Math.min(room, row.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8)))}px`; };
    place();
    const size = new ResizeObserver(place);
    size.observe(el); size.observe(pane); size.observe(row);
    sheet.addEventListener('scroll', place, {passive: true});
    return () => { size.disconnect(); sheet.removeEventListener('scroll', place); };
  }, [line]);
  return ref;
}

/** onChecked는 아직 확인하지 않은 다음 문장으로 넘어간다. 없으면 거짓이다 */
function Why({line, number, issues, toAi, onChecked}: {line: Line; number: number; issues: NonNullable<Tools['data']['reviews']['script']>['issues']; toAi: () => void; onChecked: (needs: string[], skip: string) => boolean}) {
  const t = useCurrent(), {research, scenes, view, script} = t.data, need = view.lines[number - 1]?.need, beside = useBeside(line.id), [adding, setAdding] = useState(false), [checking, setChecking] = useState(false);
  const cards = line.source_ids.map((id) => research.materials.find((m) => m.id === id)).filter((m) => m !== undefined), hard = scenes.scenes.find((s) => s.line_id === line.id && s.hard)?.hard;
  const left = issues.map((issue, at) => ({...issue, at})).filter((i) => i.closed === null), open = left.filter((i) => i.severity === 'must_fix'), hints = left.filter((i) => i.severity === 'suggest' && i.target_id === line.id), doubts = (t.data.reviews.script?.for_human ?? []).filter((x) => x.target_id === line.id && need === 'check'), own = open.filter((i) => i.target_id === line.id), whole = open.filter((i) => !script.lines.some((l) => l.id === i.target_id));
  const accept = async (at: number) => { await act(server.projects[':p'].issues[':at'].accept.$post({param: {p: t.id, at: String(at)}})); await t.refresh(); };
  const confirm = async () => { setChecking(true); await t.settle(); await act(server.projects[':p'].lines[':l'].check.$post({param: {p: t.id, l: line.id}})); await t.refresh(); setChecking(false);
    if (!onChecked(['check'], line.id)) toast('사실 확인을 마쳤습니다. 더빙 목소리를 선택해 주세요');
  };
  // 문장이 많으면 손을 옮기지 않고 이어서 확인할 수 있어야 한다
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => { if (e.ctrlKey && e.key === 'Enter' && need === 'check' && !checking && !document.querySelector('dialog[open]')) { e.preventDefault(); void confirm(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  const attach = (id: string) => setLine(t, line.id, {source_ids: line.source_ids.includes(id) ? line.source_ids.filter((x) => x !== id) : [...line.source_ids, id]});
  return (
    <>
      <div className={part.scroll}><div ref={beside} className={css.beside}>
        {whole.map((i) => <div key={i.at} style={{marginBottom: 12}}><Notice tone="bad" icon="warn" title="대본 전체에서 고칠 점이 있습니다">{i.reason}<br />{i.fix}<div style={{marginTop: 8}}><Button size="small" onClick={() => accept(i.at)}>그대로 사용</Button></div></Notice></div>)}
        {need === 'source' && <Notice tone="bad" icon="warn" title={/\d/.test(line.text) ? '근거를 찾지 못한 숫자입니다' : '근거가 없는 문장입니다'}>조사한 자료와 연결되지 않았습니다. 숫자를 빼거나, 근거를 골라 연결하거나, 근거 자료를 추가해 주세요.</Notice>}
        {own.map((i) => <div key={i.at} style={{marginBottom: 12}}><Notice tone="bad" icon="warn" title={i.reason}>{i.fix}<div style={{marginTop: 8}}><Button size="small" onClick={() => accept(i.at)}>그대로 사용</Button></div></Notice></div>)}
        {doubts.map((x) => <div key={x.reason} style={{marginBottom: 12}}><Notice tone="ask" icon="flag" title="직접 확인해 주세요">{x.reason}</Notice></div>)}
        {hints.map((i) => <div key={i.at} style={{marginBottom: 12}}><Notice title="이렇게 고치면 더 좋습니다">{i.reason}<br />{i.fix}</Notice></div>)}
        <FactOf id={line.id} />
        {!cards.length && !need && <Notice title="확인할 내용이 없는 문장입니다">숫자나 조사한 사실이 들어 있지 않습니다.</Notice>}
        {cards.map((m) => (
          <div key={m.id} className={css.paper}>
            <h3 className={css.only}>자료의 원문</h3>
            {m.quote_ko && m.quote_ko !== m.quote && <p className={css.ko}>{m.quote_ko}</p>}
            <p className={m.quote_ko && m.quote_ko !== m.quote ? css.origin : css.ko}><mark>{m.quote}</mark></p>
            <div><Origin of={m} /></div>
          </div>
        ))}
        {hard && <div style={{marginTop: 14}}><Notice icon="search" title="맞는 자료를 찾기 어려운 장면입니다">{hard}</Notice></div>}
        {research.materials.length > 0 && <details className={part.box}><summary><b>근거 연결하기</b> <span className={ui.s}>조사한 근거 {research.materials.length}개</span></summary>
          <div style={{marginTop: 8}}>{research.materials.map((m) => <label key={m.id} className={part.checkbox}><input type="checkbox" checked={line.source_ids.includes(m.id)} onChange={() => attach(m.id)} /><span>{m.claim}<small>{m.publisher}</small></span></label>)}</div>
        </details>}
      </div></div>
      <div className={part.foot}>
        {need === 'check' && <Button look="primary" icon="check" disabled={checking} title="Ctrl+Enter" onClick={confirm}>사실 확인 완료</Button>}
        {need === 'source' && <Button look="primary" icon="file" onClick={() => setAdding(true)}>근거 자료 추가</Button>}
        <Button onClick={toAi}>AI로 수정</Button>
        {need === 'check' && <span className={ui.s}>Ctrl+Enter</span>}
      </div>
      {adding && <SourceDialog onClose={() => setAdding(false)} />}
    </>
  );
}
type Material = Tools['data']['research']['materials'][number];
function Origin({of: m}: {of: Material}) {
  const page = useCurrent().data.research.pages.find((p) => p.id === m.page_id), name = [m.publisher, page?.title].filter((x, i, all) => x && all.indexOf(x) === i).join(', ');
  return page?.url ? <a href={page.url} target="_blank" rel="noreferrer">{name}</a> : <span>{name}</span>;
}

/* ───────── AI 도움 ───────── */

const JOBS: [HelpJob, string, IconName][] = [['rewrite', 'AI로 다시 쓰기', 'redo'], ['shorter', '짧게', 'cut'], ['longer', '길게', 'list'], ['easier', '쉽게', 'eye'], ['tone', '친근한 말투로', 'chat']];

function Help({line, at, suggestion: g, setSuggestion, pick, onChanged}: {line: Line; at: number; suggestion: Suggestion | null; setSuggestion: (s: Suggestion | null) => void; pick: (id: string) => void; onChanged: (id: string, before: string) => void}) {
  const t = useCurrent(), {view, script} = t.data, last = script.lines.at(-1)!, busy = t.busy === 'line', current = g && script.lines.find((l) => l.id === g.line), option = g && g.pick !== null ? g.options[g.pick] : undefined;
  const ask = async (job: HelpJob, request?: string, id = line.id) => {
    setSuggestion(null);
    const made = await t.help('line', {task: 'line', id, job, ...(request && {request})});
    if (made?.options) setSuggestion({line: id, job, request, options: made.options, pick: job === 'hooks' ? null : 0, note: made.note});
  };
  const apply = async () => {
    if (!g || !option) return;
    const {text, source_ids} = option;
    let made = g.line;
    const ok = await t.editLines((all) => {
      if (g.job !== 'continue') return all.map((l) => (l.id === g.line ? {...l, text, source_ids} : l));
      made = String(Math.max(script.last_line, ...all.map((l) => Number(l.id) || 0)) + 1).padStart(2, '0');
      return [...all, {id: made, section_id: all.at(-1)!.section_id, text, source_ids, checked: null, read_as: null, gap: null}];
    });
    if (!ok) return;
    setSuggestion(null);
    onChanged(made, g.job === 'continue' ? '' : current?.text ?? '');
    pick(made);
    toast(g.job === 'continue' ? '문장을 이어 썼습니다' : '문장을 바꿨습니다', t.undo);
  };
  return (
    <>
      <div className={part.scroll}>
        <p><b>{at + 1}번 문장</b> <span className={ui.s}>{view.guess && '예상 '}{clock(view.lines[at]!.start)}</span><br />{line.text}</p>
        <div className={css.jobs}>{JOBS.map(([job, name, icon]) => <Button key={job} size="small" icon={name.includes('AI') ? undefined : icon} look={g?.job === job && g.line === line.id ? 'on' : undefined} disabled={t.busy !== null} onClick={() => ask(job)}>{name}</Button>)}
          {at === 0 && <Button size="small" icon="list" look={g?.job === 'hooks' ? 'on' : undefined} disabled={t.busy !== null} onClick={() => ask('hooks')}>첫 문장 후보 3개</Button>}</div>
        {busy && <div className={cx(css.card, part.row)}><Spinner told /><span>AI가 고치고 있습니다</span></div>}
        {g && current && <div className={css.card}>
          {g.request && <p className={part.request}>{g.request}</p>}
          {g.job === 'hooks'
            ? <><h3>첫 문장 후보 <AiNote>구성과 근거를 바탕으로 AI가 작성</AiNote></h3><div role="radiogroup" aria-label="첫 문장 후보">{g.options.map((o, i) => <Radio key={o.text} checked={g.pick === i} onPick={() => setSuggestion({...g, pick: i})}>{o.text}</Radio>)}</div></>
            : <div className={css.compare}><div><span className={ui.s}>{g.job === 'continue' ? '마지막 문장' : '현재'}</span><p>{current.text}</p></div>{g.options.map((o, i) => <div key={o.text}><span className={ui.s}>{g.job === 'continue' ? '이어질 문장' : 'AI 제안'}</span>{g.options.length > 1 ? <Radio checked={g.pick === i} onPick={() => setSuggestion({...g, pick: i})}><b>{o.text}</b></Radio> : <p><b>{o.text}</b></p>}</div>)}</div>}
          {g.note && <p className={ui.s} style={{marginTop: 8}}>{g.note}</p>}
          <p className={ui.s} style={{marginTop: 8}}>{option?.source_ids.length ? '사실이 들어간 문장입니다. 적용하면 근거를 다시 확인합니다.' : '적용하기 전에는 대본이 바뀌지 않습니다.'}</p>
          <div className={part.row} style={{marginTop: 8}}><Button look="primary" size="small" icon="check" disabled={!option} onClick={apply}>적용</Button><Button size="small" onClick={() => setSuggestion(null)}>취소</Button></div>
        </div>}
        <div className={part.box}><h3>AI에게 요청하기</h3><p className={ui.s}>예: 이 문장을 질문으로 바꿔 줘, 조금 더 긴장감 있게</p><div style={{margin: '8px 0 10px'}}><Ask placeholder="원하는 수정을 적어 주세요" busy={t.busy !== null} onSend={(text) => ask('free', text)} /></div><Button size="small" icon="plus" disabled={t.busy !== null} onClick={() => { pick(last.id); void ask('continue', undefined, last.id); }}>마지막 문장 뒤에 이어서 쓰기</Button></div>
      </div>
      <div className={cx(part.foot, ui.s)}>다른 문장을 누르면 그 문장을 고칠 수 있습니다</div>
    </>
  );
}

/* ───────── 템플릿 ───────── */

const TEMPLATES = {time: ['사건을 시간순으로', '일이 일어난 순서대로 이야기합니다'], ask: ['질문과 답', '궁금한 질문을 던지고 하나씩 답합니다'], why: ['원인 찾기', '결과를 먼저 보여 주고 이유를 거슬러 올라갑니다'], vs: ['둘을 비교', '두 가지를 나란히 놓고 차이를 보여 줍니다']} as const;
type Shape = {paragraphs: number; shares: number[]; average: number};

function Template() {
  const t = useCurrent(), now = t.data.script.template?.kind, [kind, setKind] = useState<keyof typeof TEMPLATES | null>(null), [text, setText] = useState(''), [shape, setShape] = useState<(Shape & {from: {text: string} | {project: string}}) | null>(null), [old, setOld] = useState<({id: string; title: string} & Shape)[]>([]);
  useEffect(() => { read(server.scripts.$get()).then((all) => setOld(all.filter((s) => s.id !== t.id))).catch(() => {}); }, [t.id]);
  const busy = t.running !== null;
  const apply = (template: NonNullable<Tools['data']['script']['template']>) => t.run('script', {template});
  const analyze = async () => { const made = await act(server.shape.$post({json: {text}})); if (made) setShape({...made, from: {text}}); };
  return (
    <>
      <div className={part.scroll}>
        <p>이야기를 풀어 가는 순서를 고르면 AI가 그 순서에 맞춰 대사를 다시 구성합니다.</p>
        <div role="radiogroup" aria-label="대본 템플릿" style={{marginTop: 10}}>{(Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]).map((k) => <Radio key={k} checked={(kind ?? now) === k} onPick={() => { setKind(k); setShape(null); }}><b>{TEMPLATES[k][0]}</b>{now === k && <> <span className={cx(ui.tag, ui.tagGood)}>사용 중</span></>}<small>{TEMPLATES[k][1]}</small></Radio>)}</div>
        {kind && kind !== now && <div className={css.card}><h3>{TEMPLATES[kind][0]}</h3><p className={ui.s}>직접 고친 문장은 그대로 두고 나머지 문장을 다시 씁니다. 사실 확인과 더빙은 다시 해야 합니다. 되돌리기를 누르면 지금 대본으로 돌아옵니다.</p><div className={part.row} style={{marginTop: 8}}><Button look="primary" size="small" icon="check" disabled={busy} onClick={() => apply({kind, text: null, project: null})}>이 템플릿 적용</Button><Button size="small" onClick={() => setKind(null)}>취소</Button></div></div>}
        <details className={part.box}><summary><b>내 글에서 구조 가져오기</b></summary>
          <p className={ui.s} style={{margin: '6px 0'}}>문단 수, 길이 비율, 문장 길이만 참고합니다. 문장은 가져오지 않습니다.</p>
          <textarea className={ui.input} rows={4} aria-label="내 글" placeholder="마음에 드는 대본이나 글을 붙여넣으세요" value={text} onChange={(e) => setText(e.target.value)} />
          <div style={{marginTop: 8}}><Button size="small" disabled={text.trim().length < 30} onClick={analyze}>구조 분석</Button></div>
          {old.length > 0 && <><h3 style={{marginTop: 16}}>이전 영상의 대본을 템플릿으로</h3>{old.map(({id, title, ...s}) => <Radio key={id} checked={Boolean(shape && 'project' in shape.from && shape.from.project === id)} onPick={() => setShape({...s, from: {project: id}})}><b>{title}</b><small>문단 {s.paragraphs}개, 문장 평균 {s.average}자</small></Radio>)}</>}
          {shape && <div className={css.card}><h3>분석 결과</h3><dl className={ui.facts}><dt>문단</dt><dd>{shape.paragraphs}개</dd><dt>길이 비율</dt><dd>{shape.shares.map((x) => `${x}%`).join(' : ')}</dd><dt>문장 평균</dt><dd>{shape.average}자</dd></dl><p className={ui.s} style={{marginTop: 6}}>이 비율에 가깝게 문장을 길거나 짧게 바꿉니다.</p><div className={part.row} style={{marginTop: 8}}><Button look="primary" size="small" icon="check" disabled={busy} onClick={() => apply('text' in shape.from ? {kind: 'text', text: shape.from.text, project: null} : {kind: 'video', text: null, project: shape.from.project})}>이 구조로 대본 바꾸기</Button><Button size="small" onClick={() => setShape(null)}>취소</Button></div></div>}
        </details>
      </div>
      <div className={cx(part.foot, ui.s)}>비슷한 구성을 계속 쓰면 영상이 서로 닮아 보일 수 있습니다</div>
    </>
  );
}

/* ───────── 쓰는 동안 ───────── */

/** 문장이 나오기 전에는 구성의 길이로 빈 칸을 보인다 */
function Waiting() {
  const {data: {script}} = useCurrent();
  let at = 0;
  const sections = script.sections.map((s) => { const start = at; at += s.seconds; return {...s, start}; });
  const clips = sections.flatMap((s) => { const n = Math.max(1, s.shows.length); return Array.from({length: n}, (_, i): Clip => ({id: `${s.id}-${i}`, start: s.start + (s.seconds * i) / n, seconds: s.seconds / n, label: s.name})); });
  return <Strip sections={sections} clips={clips} total={at || 1} />;
}

const STEPS = ['대본 작성', '숫자와 이름을 자료와 비교', '읽기 좋게 다듬기', '장면 나누기'];
function Writing({groups}: {groups: ReturnType<typeof groupsOf>}) {
  const t = useCurrent(), usual = useUsual(), {script, view, job} = t.data, at = Math.max(0, STEPS.indexOf(job?.step ?? '')), fresh = at > 0;
  return (
    <div className={css.three}>
      <nav className={cx(part.pane, part.left)}><div className={part.head}><h2>구간</h2></div><div className={part.scroll} style={{padding: '10px 8px'}}>{script.sections.map((s) => <div key={s.id} className={css.section}><b>{s.name}</b><span>{fresh ? `${script.lines.filter((l) => l.section_id === s.id).length}문장` : '작성 중'}</span></div>)}</div></nav>
      <div className={part.work}><div className={css.page}>
        <h2 className={part.title}>{t.project.title}</h2><div style={{marginTop: 6}}><AiNote>{fresh ? '대본을 다 쓰고 자료와 비교하는 중' : '구성과 조사한 근거를 바탕으로 AI가 작성하는 중'}</AiNote></div>
        {fresh ? groups.map((g, i) => <div key={i}><h3 className={css.part}>{g.name}</h3>{g.lines.map(({line, at: n}) => <div key={line.id} className={css.line}><i>{clock(view.lines[n]!.start)}</i><div>{line.text}</div></div>)}</div>)
          : <div style={{padding: '14px 60px'}}><Bones widths={['88%', '64%', '92%', '58%', '80%', '70%']} /></div>}
      </div></div>
      <aside className={cx(part.pane, part.right)}><div className={part.head}><h2>진행 상황</h2><span className={ui.gap} /><Spinner /></div><MonitorSlot /><div className={part.scroll}><Todo steps={STEPS} at={at} /><p className={ui.s} style={{marginTop: 12}}>{usual}. 창을 닫아도 계속 진행됩니다.</p><Later /></div><div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button></div></aside>
    </div>
  );
}

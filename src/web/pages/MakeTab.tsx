import {useEffect, useRef, useState, type DragEvent, type ReactNode} from 'react';
import {LIMITS, sideOf} from '../../look.ts';
import {MAKE, usdText, usdToMake} from '../../models.ts';
import {aboutOf, blockOf, clipSeconds, GEMINI_APP, insteadOf, isReal, KIND, madeName, NO_ORDER, orderText, polished, TOOLS, withJosa, type About, type Kind, type Order} from '../../order.ts';
import {castOf} from '../../real.ts';
import {act, server, upload, useSettings, type ProjectData} from '../api.ts';
import {mediaOf, type Row} from '../board.tsx';
import {part, Thumb, useDraft} from '../parts.tsx';
import {useCurrent, type Media} from '../project.tsx';
import {alarm, Button, cx, Dialog, Icon, IconButton, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import css from './MakeTab.module.css';

/** AI로 이미지와 영상 클립을 만드는 곳. 주문 글을 복사해 밖에서 만들어 넣거나(0원), 유료 키로 바로 만든다. 만든 것은 이 장면의 후보로만 들어간다 */

const aboutIn = ({view, scenes, project, edit}: ProjectData, id: string): About | null => aboutOf(view.board, scenes.scenes, id, {mood: project.brief?.tone.value ?? null, look: edit.look, side: sideOf(project)});
const PAID = {no: '요금은 나가지 않았습니다.', maybe: '요금이 나갔을 수 있습니다. 그 회사의 사용 내역에서 확인할 수 있습니다.', yes: '요금은 나갔습니다.'} as const;
type Make = ProjectData['makes'][number];

/** 만드는 중, 이어서 받을 것, 실패한 것. gone이면 그 장면이 지금은 없다 */
function Status({of: m, gone}: {of: Make; gone: boolean}) {
  const t = useCurrent(), param = {p: t.id}, name = KIND[m.kind], [asking, setAsking] = useState(false), close = async () => { await act(server.projects[':p'].makes[':k'].$delete({param: {...param, k: m.id}})); await t.refresh(); };
  if (m.waiting) return <Notice tone="ask" icon="clock" title={`${gone ? '지금은 없는 장면에서 ' : ''}요청한 ${withJosa(name, ['이', '가'])} 있습니다`}>{m.error ? `${m.error.message}. ${m.error.next} ${PAID[m.error.paid]}` : '결과를 받기 전에 멈췄습니다. 이어서 받으면 추가 요금이 없습니다.'}<div className={part.row} style={{marginTop: 8}}><Button size="small" icon="down" onClick={async () => { await act(server.projects[':p'].makes.resume.$post({param})); await t.refresh(); }}>이어서 받기</Button><Button size="small" icon="x" onClick={() => setAsking(true)}>받지 않고 닫기</Button></div>
    {asking && <Dialog title="받지 않고 닫을까요?" width={440} onClose={() => setAsking(false)} foot={<><span className={ui.gap} /><Button onClick={() => setAsking(false)}>취소</Button><Button look="warn" onClick={close}>받지 않고 닫기</Button></>}><p>이미 시킨 작업이라 요금이 나갔을 수 있습니다. 닫으면 이 {withJosa(name, ['은', '는'])} 받을 수 없습니다.</p></Dialog>}</Notice>;
  if (m.state !== 'failed') return <Notice icon="clock" title={`${withJosa(name, ['을', '를'])} 만들고 있습니다`}>{m.kind === 'clip' ? '몇 분 걸립니다. 다른 장면을 고치고 있어도 되고, 끝나면 후보에 들어갑니다.' : '1분쯤 걸립니다. 끝나면 후보에 들어갑니다.'}<div className={part.row} style={{marginTop: 8}}><Spinner /><Button size="small" icon="x" onClick={async () => { await act(server.projects[':p'].makes.$delete({param})); await t.refresh(); }}>모두 중지</Button></div></Notice>;
  return <Notice tone="bad" icon="warn" title={m.error!.message}>{m.error!.next} {PAID[m.error!.paid]}<div className={part.row} style={{marginTop: 8}}><Button size="small" icon="x" onClick={close}>닫기</Button></div></Notice>;
}

export function MakeTab({row, locked, onSearch, children}: {row: Row; locked: boolean; /** 실제 자료를 찾으러 간다 */ onSearch: () => void; /** 이 장면에 만든 것들 */ children: ReactNode}) {
  const t = useCurrent(), {data} = t, scene = mediaOf(data, row).scene!, [kind, setKind] = useState<Kind>(scene.media === 'clip' ? 'clip' : 'image'), about = aboutIn(data, row.id)!, {keys} = useSettings().data?.ai ?? {keys: null};
  const order = scene.order ?? NO_ORDER, instead = insteadOf(order), {text, own, stale, auto} = orderText(kind, about), block = blockOf(scene, text, castOf(data.project, data.scenes.scenes)), real = isReal(scene), mood = data.project.brief?.tone.value ?? null, [tool, setTool] = useState<string>(TOOLS[0]), [other, setOther] = useState(''), [busy, setBusy] = useState<'polish' | 'add' | 'make' | null>(null), [ideas, setIdeas] = useState<{kind: string; shows: string}[]>([]), /** 다듬는 사이에 글을 고쳐 넣지 않은 글 */ [held, setHeld] = useState<{row: string; kind: Kind; made: {text: string; base: string}} | null>(null);
  /** 다른 칸을 고치는 사이에도 덮지 않게 저장하기 직전의 값에 더한다 */
  const save = (patch: Partial<Order>) => t.editScenes([{id: row.id, order: {...(t.now().scenes.scenes.find((s) => s.id === row.id)?.order ?? NO_ORDER), ...patch}}]);
  const leave = (patch: Partial<Order>) => t.leaveScenes([{id: row.id, order: {...order, ...patch}}]);
  const wish = useDraft(order.wish, (next) => save({wish: next}), (next) => leave({wish: next}));
  const written = (next: string) => ({[kind]: !next.trim() || next === auto ? null : {text: next, base: auto}});
  const draft = useDraft(text, (next) => save(written(next)), (next) => leave(written(next)));
  const add = async (file: File | undefined) => {
    const name = tool === '직접 입력' ? other.trim() : tool;
    if (!file || busy || locked || block) return;
    if (!name) return alarm('어디에서 만들었는지 적어 주세요');
    setBusy('add');
    await wish.flush(); await draft.flush();
    const id = await upload(t.id, file, true, '', {tool: name, scene: row.id});
    await t.refresh();
    if (id && await t.pickMedia(row.id, id)) toast('이 장면에 넣었습니다');
    setBusy(null);
  };
  const pasted = useRef(add);
  pasted.current = add;
  // 다른 곳에서 만든 그림을 복사해 와 이 화면 어디서든 붙여넣는다
  useEffect(() => { const on = (e: ClipboardEvent) => { const file = e.clipboardData?.files[0]; if (file) { e.preventDefault(); void pasted.current(file); } }; addEventListener('paste', on); return () => removeEventListener('paste', on); }, []);
  const polish = async () => {
    setBusy('polish');
    setHeld(null);
    await wish.flush(); await draft.flush();
    const orderNow = () => t.now().scenes.scenes.find((s) => s.id === row.id)?.order ?? null, before = orderNow(), base = orderText(kind, aboutIn(t.now(), row.id)!).auto;
    const made = await act(server.projects[':p'].scenes[':s'].order.$post({param: {p: t.id, s: row.id}}));
    if (made?.instead.length) setIdeas(made.instead);
    else if (made?.[kind]) {
      // 기다리는 사이에 적던 글까지 저장한 뒤에 견준다
      await draft.flush();
      const next = {text: made[kind], base}, patch = polished(kind, before, orderNow(), next);
      if (patch) await save(patch); else { setHeld({row: row.id, kind, made: next}); toast('기다리는 사이에 고친 글을 그대로 두었습니다'); }
    }
    setBusy(null);
  };
  const copy = async (go: boolean) => {
    await wish.flush(); await draft.flush();
    const now = orderText(kind, aboutIn(t.now(), row.id)!).text;
    try { await navigator.clipboard.writeText(now); toast('주문 글을 복사했습니다'); } catch { return alarm('복사하지 못했습니다. 글을 선택해 Ctrl+C를 눌러 주세요'); }
    if (go) window.open(GEMINI_APP, '_blank', 'noopener');
  };
  const make = async () => {
    setBusy('make');
    await wish.flush(); await draft.flush(); await t.settle();
    await act(server.projects[':p'].makes.$post({param: {p: t.id}, json: {makes: [{scene: row.id, kind}]}}));
    await t.refresh();
    setBusy(null);
  };
  /** 대본을 새로 쓰거나 문장을 고쳐 없어진 장면. 거기에서 만든 것도 잃어버리지 않게 어느 장면에서나 보인다 */
  const gone = (id: string | null) => !data.view.board.some((b) => b.id === id);
  const makes = data.makes.filter((m) => m.scene === row.id || gone(m.scene)), loose = data.media.media.filter((m) => m.ai && gone(m.ai.scene) && !data.scenes.scenes.some((s) => s.pick === m.id)), going = makes.some((m) => m.scene === row.id && m.kind === kind && m.state !== 'failed'), seconds = clipSeconds(row.seconds), off = locked || busy !== null, file = useRef<HTMLInputElement>(null);
  const drop = (e: DragEvent) => { e.preventDefault(); void add(e.dataTransfer.files[0]); };
  return (
    <div className={css.make}>
      {makes.map((m) => <Status key={m.id} of={m} gone={gone(m.scene)} />)}
      {children}
      {block && <Notice tone="ask" icon="warn" title={block.title}>{block.why}<div className={part.row} style={{marginTop: 8, flexWrap: 'wrap'}}><Button size="small" icon="search" onClick={onSearch}>실제 자료 검색</Button>{real && !instead && <Button size="small" disabled={off} onClick={polish}>대신 보여 줄 것 추천받기</Button>}{busy === 'polish' && <Spinner />}</div></Notice>}
      {ideas.length > 0 && <div role="group" aria-label="대신 보여 줄 것" className={css.ideas}>{ideas.map((x) => <button key={x.kind} type="button" className={part.radio} disabled={off} onClick={() => { setIdeas([]); wish.change(x.shows); void wish.flush(); }}><span><b>{{thing: '물건', place: '장소', symbol: '상징'}[x.kind]}</b><small>{x.shows}</small></span></button>)}</div>}
      <label className={css.field}><b>{real ? '대신 보여 줄 것' : '이 장면에서 더 원하는 것'}</b><textarea className={ui.input} rows={2} maxLength={LIMITS.wish} value={wish.text} placeholder={real ? '예: 빈 조종석의 계기판에 불이 켜져 있다' : '예: 창밖에 새벽빛이 들어오게'} disabled={locked} onChange={(e) => wish.change(e.target.value)} onBlur={wish.flush} /></label>
      <div className={css.mood}>
        <label className={part.checkbox}><input type="checkbox" checked={order.mood && mood !== null} disabled={off || mood === null} onChange={(e) => void save({mood: e.target.checked})} /><span>영상의 분위기 반영<small>{mood ?? '세부 정하기에서 분위기를 정하지 않았습니다'}</small></span></label>
        <Button size="small" onClick={() => t.go('brief')}>바꾸기</Button>
      </div>
      <Segmented wide label="만들 것" value={kind} options={[{value: 'image', text: '이미지'}, {value: 'clip', text: `영상 클립 ${seconds}초`}]} onChange={(next) => { void draft.flush(); setKind(next); }} />
      {row.seconds > seconds && kind === 'clip' && <p className={ui.s}>장면이 {row.seconds.toFixed(1)}초라 만들 수 있는 가장 긴 클립({LIMITS.madeClip[1]}초)보다 깁니다. 이미지를 쓰거나 장면을 나눠 주세요.</p>}
      {!(block && real && !instead) && <>
        <div>
          <div className={css.title}><b id="order-text">AI 이미지 주문 글</b><span className={ui.gap} /><Button size="small" icon="pen" disabled={off} onClick={polish}>AI로 다듬기</Button><IconButton icon="undo" label="자동 주문 글로 되돌리기" disabled={off || !own} onClick={() => save({[kind]: null})} />{busy === 'polish' && <Spinner />}</div>
          {held?.row === row.id && held.kind === kind && <Notice icon="pen" title="다듬은 글이 왔습니다">기다리는 사이에 글을 고쳐 바꾸지 않았습니다.<details><summary>다듬은 글 보기</summary><p className={css.prompt}>{held.made.text}</p></details><div className={part.row} style={{marginTop: 8}}><Button size="small" disabled={off} onClick={async () => { await draft.flush(); if (await save({[kind]: held.made})) setHeld(null); }}>다듬은 글 사용</Button></div></Notice>}
          <textarea key={kind} className={cx(ui.input, css.text)} aria-labelledby="order-text" maxLength={LIMITS.order} value={draft.text} disabled={locked} onChange={(e) => draft.change(e.target.value)} onBlur={draft.flush} />
          {stale && <p className={css.note}>글을 고친 뒤에 장면이나 분위기가 바뀌었습니다. 되돌리기를 누르면 바뀐 내용으로 다시 만듭니다.</p>}
        </div>
        {!block && <>
          <section className={css.way}>
            <h3>무료: Gemini 앱에서 만들어 넣기</h3>
            <div className={part.row}><Button look="primary" icon="copy" disabled={off} onClick={() => copy(true)}>복사하고 Gemini 열기</Button><Button icon="copy" disabled={off} onClick={() => copy(false)}>복사만</Button></div>
            {kind === 'clip' && <p className={ui.s}>Gemini 앱에서 영상을 만들려면 구글의 유료 구독이 필요합니다.</p>}
            <button type="button" className={css.drop} disabled={off} onClick={() => file.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={drop}>{busy === 'add' ? <Spinner /> : <Icon name="up" />}<span><b>만든 파일을 끌어다 놓거나 Ctrl+V</b><span className={ui.s}>눌러서 선택해도 됩니다. 이 장면에 바로 넣습니다</span></span></button>
            <input ref={file} type="file" hidden accept="image/jpeg,image/png,video/mp4,video/quicktime,video/webm" onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ''; }} />
            <label className={part.row}><span className={ui.s}>만든 도구</span><select className={cx(ui.input, css.tool)} value={tool} onChange={(e) => setTool(e.target.value)}>{[...TOOLS, '직접 입력'].map((x) => <option key={x}>{x}</option>)}</select></label>
            {tool === '직접 입력' && <input className={ui.input} aria-label="도구 이름" placeholder="예: Midjourney" maxLength={LIMITS.tool} value={other} onChange={(e) => setOther(e.target.value)} />}
          </section>
          <section className={css.way}>
            <h3>유료: 여기에서 바로 만들기</h3>
            {keys && !keys.gemini_paid ? <p className={ui.s}>설정의 AI에 Gemini 유료 키를 넣으면 쓸 수 있습니다. 넣지 않아도 위의 무료 방법은 그대로 됩니다.</p>
              : <div className={part.row}><Button icon={kind === 'clip' ? 'video' : 'photo'} disabled={off || going || !keys} onClick={make}>{KIND[kind]} 만들기, 약 {usdText(usdToMake(kind, seconds))}</Button>{busy === 'make' && <Spinner />}</div>}
          </section>
        </>}
      </>}
      {loose.length > 0 && <section className={css.way}><h3>지금은 없는 장면에서 만든 것</h3><p className={ui.s}>누르면 이 장면에 사용합니다.</p><div className={css.loose}>{loose.map((m) => <button key={m.id} type="button" aria-label={`${madeName(m.kind)}, ${m.ai!.made}`} disabled={off} onClick={() => t.pickMedia(row.id, m.id)}><Thumb of={m} bare /></button>)}</div></section>}
    </div>
  );
}

/** 만든 도구와 주문 글, 완성 영상에 적을지 */
export function MadeFacts({of: m, locked}: {of: Media; locked: boolean}) {
  const t = useCurrent(), ai = m.ai!, name = madeName(m.kind);
  return (
    <div className={css.facts}>
      <label className={part.checkbox}><input type="checkbox" checked={ai.label} disabled={locked} onChange={async (e) => { await act(server.projects[':p'].media[':m'].$patch({param: {p: t.id, m: m.id}, json: {label: e.target.checked}})); await t.refresh(); }} /><span>화면에 “{name}” 표시<small>출처 표시를 꺼도 이 글은 나옵니다</small></span></label>
      <details><summary>사용한 주문 글</summary><p className={css.prompt}>{ai.prompt}</p></details>
    </div>
  );
}

/* ───────── 여러 장면 ───────── */

/** 고른 장면들의 이미지나 영상 클립을 한 번에 만든다. 금액은 확인 창에서 한 번 더 본다 */
export function MakeMany({onClose}: {onClose: () => void}) {
  const t = useCurrent(), {data} = t, {keys} = useSettings().data?.ai ?? {keys: null}, [kind, setKind] = useState<Kind>('image'), [busy, setBusy] = useState(false);
  const rows = data.view.board.map((row, i) => { const {scene, picked} = mediaOf(data, row), about = aboutIn(data, row.id)!, going = data.makes.some((m) => m.scene === row.id && m.kind === kind && m.state !== 'failed'); return {row, number: i + 1, picked, usd: usdToMake(kind, clipSeconds(row.seconds)), why: going ? '이미 만들고 있습니다' : scene ? blockOf(scene, orderText(kind, about).text, data.scenes.scenes)?.title ?? (kind === 'clip' && row.seconds > LIMITS.madeClip[1] ? `장면이 ${LIMITS.madeClip[1]}초보다 깁니다` : null) : '장면이 없습니다'}; });
  const [on, setOn] = useState<string[]>(() => rows.filter((r) => !r.picked && !r.why).slice(0, LIMITS.makes).map((r) => r.row.id)), chosen = rows.filter((r) => on.includes(r.row.id) && !r.why), usd = chosen.reduce((n, r) => n + r.usd, 0);
  const go = async () => {
    setBusy(true);
    await t.settle();
    const ok = await act(server.projects[':p'].makes.$post({param: {p: t.id}, json: {makes: chosen.map((r) => ({scene: r.row.id, kind}))}}));
    await t.refresh();
    setBusy(false);
    if (ok) { toast(`${chosen.length}개 장면을 만들기 시작했습니다. 끝나면 장면의 후보에 들어갑니다`); onClose(); }
  };
  return (
    <Dialog title="여러 장면을 AI로 만들기" width={720} onClose={onClose} foot={<><span>{chosen.length ? <><b>{chosen.length}개 장면</b>, 예상 비용 약 {usdText(usd)}</> : '장면을 선택해 주세요'}</span><span className={ui.gap} />{busy && <Spinner />}<Button onClick={onClose}>취소</Button><Button look="primary" disabled={!chosen.length || chosen.length > LIMITS.makes || busy || !keys?.gemini_paid || t.running !== null} onClick={go}>금액 확인하기</Button></>}>
      {keys && !keys.gemini_paid && <div style={{marginBottom: 12}}><Notice tone="ask" icon="info" title="Gemini 유료 키가 필요합니다">설정의 AI에서 키를 넣을 수 있습니다. 무료로 만들려면 장면을 하나씩 열어 주문 글을 복사해 주세요.</Notice></div>}
      <p>만든 것은 각 장면의 후보로 들어갑니다. 지금 쓰는 자료는 바뀌지 않습니다. 한 번에 {LIMITS.makes}개까지 만듭니다.</p>
      <div style={{margin: '12px 0', maxWidth: 280}}><Segmented wide label="만들 것" value={kind} options={[{value: 'image', text: `이미지, ${MAKE.image.name}`}, {value: 'clip', text: '영상 클립'}]} onChange={setKind} /></div>
      <table className={css.many}><tbody>{rows.map(({row, number, picked, why, usd: one}) => (
        <tr key={row.id} className={why ? css.off : undefined}>
          <td><input type="checkbox" id={`make-${row.id}`} aria-label={`${number}번 장면`} disabled={why !== null} checked={on.includes(row.id) && !why} onChange={(e) => setOn(e.target.checked ? [...on, row.id] : on.filter((x) => x !== row.id))} /></td>
          <td>{picked ? <Thumb of={picked} bare /> : <span className={css.none}>자료 없음</span>}</td>
          <td><label htmlFor={`make-${row.id}`}><b>{number}번</b> {row.text}{why && <small>{why}</small>}</label></td>
          <td>{!why && usdText(one)}</td>
        </tr>
      ))}</tbody></table>
    </Dialog>
  );
}

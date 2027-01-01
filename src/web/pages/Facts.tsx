import {useState} from 'react';
import {isWeak, within} from '../../ai/checks.ts';
import type {Fact} from '../../schema.ts';
import {act, server} from '../api.ts';
import {part} from '../parts.tsx';
import {useCurrent, type Tools} from '../project.tsx';
import {Button, cx, Dialog, Icon, Notice, Spinner, toast, ui} from '../ui.tsx';
import {useAiNote} from './Ai.tsx';
import css from './Facts.module.css';

/** 사실 확인을 한 화면에서 한꺼번에 한다. 문제가 있는 문장이 위에 모이고 "모두 확인"에는 들어가지 않는다 */

const VERDICTS = {right: ['맞음', ui.tagGood], wrong: ['다름', ui.tagBad], unsure: ['확인 못 함', ui.tagAsk]} as const;
const KINDS = {public: '공공기관', official: '공식 사이트', academic: '학술 자료', encyclopedia: '백과사전', news: '언론', other: '그 밖'} as const;
const CARD_KINDS = {official: 'official', research: 'academic', company: 'official', news: 'news', other: 'other'} as const;
type Source = Pick<Fact['sources'][number], 'url' | 'title' | 'publisher' | 'kind' | 'quote' | 'quote_ko' | 'verified'>;

/** 대본을 쓸 때 본 자료 카드. 조사하면서 원문에 있는 것만 남겼다. 직접 붙여넣은 글에는 주소가 없다 */
const cardsOf = ({research, script}: Tools['data'], id: string): (Omit<Source, 'url'> & {url: string | null})[] => (script.lines.find((l) => l.id === id)?.source_ids ?? []).flatMap((c) => {
  const m = research.materials.find((x) => x.id === c), page = research.pages.find((p) => p.id === m?.page_id);
  return m ? [{url: page?.url ?? null, title: page?.title ?? '직접 추가한 글', publisher: m.publisher, kind: CARD_KINDS[m.source_type], quote: m.quote, quote_ko: m.quote_ko, verified: true}] : [];
});
const hostOf = (url: string) => { try { return decodeURI(new URL(url).host.replace(/^www\./, '')); } catch { return url; } };

const Verdict = ({fact}: {fact: Fact | null}) => { const [name, look] = fact ? VERDICTS[fact.verdict] : ['AI 확인 전', undefined]; return <span className={cx(ui.tag, look)}>{name}</span>; };
const Evidence = ({of: s}: {of: ReturnType<typeof cardsOf>[number]}) => (
  <div className={css.source}>
    <p>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{[s.publisher, s.title].filter((x, i, all) => x && all.indexOf(x) === i).join(', ')}</a> : <b>{s.title}</b>}</p>
    <p className={ui.s}>{[KINDS[s.kind], s.url && hostOf(s.url)].filter(Boolean).join(', ')}{!s.verified && <b className={css.missing}> 이 주소에서 같은 글을 찾지 못함</b>}</p>
    <blockquote>{s.quote}</blockquote>
    {s.quote_ko && <p className={ui.s}>{s.quote_ko}</p>}
  </div>
);
/** 주소에서 확인한 근거가 모두 공신력이 낮은 곳의 것이다. 확인하지 못한 주소는 세지 않는다 */
const Weak = ({of: sources}: {of: {url: string | null; kind: Source['kind']; verified: boolean}[]}) => { const real = sources.filter((s) => s.verified); return real.length > 0 && real.every(isWeak) && <span className={cx(ui.tag, ui.tagAsk)}>공신력 낮음</span>; };

/** 롱폼에서 만든 쇼츠에서 판정이 사라진 까닭 */
const CUT = '원본에서 받은 AI 사실 확인은 앞 문장까지 보고 판정한 것입니다. 그 문장이 이 쇼츠에서 빠지거나 바뀌어 결과를 옮기지 않았습니다. 필요하면 사실 확인을 다시 받아 주세요.';

/** 문장 하나의 판정과 근거. 대본 화면의 오른쪽에서 쓴다. 바로 아래에 나오는 자료 카드의 원문은 되풀이하지 않는다 */
export function FactOf({id}: {id: string}) {
  const {data} = useCurrent(), fact = data.view.lines.find((l) => l.id === id)?.fact, cards = cardsOf(data, id);
  if (!fact) return data.project.origin?.recheck.includes(id) ? <p className={ui.s} style={{marginBottom: 16}}>{CUT}</p> : null;
  return (
    <div className={css.one}>
      <h3>AI 사실 확인 <Verdict fact={fact} /> <Weak of={fact.sources} /></h3>
      <p>{fact.reason}{fact.fix && <><br />고친 문장: {fact.fix}</>}</p>
      {fact.sources.filter((s) => !cards.some((c) => within(s.quote, c.quote))).map((s) => <Evidence key={s.url + s.quote} of={s} />)}
    </div>
  );
}

export function FactsDialog({onClose, onOpen}: {onClose: () => void; /** 대본에서 그 문장을 연다 */ onOpen: (id: string) => void}) {
  const t = useCurrent(), {view, script, reviews, job} = t.data, [busy, setBusy] = useState(false), running = t.running === 'facts', off = busy || t.running !== null, note = useAiNote('fact-check');
  const rows = script.lines.map((line, i) => ({line, number: i + 1, ...view.lines[i]!})), left = rows.filter((r) => r.need !== null), ready = left.filter((r) => r.ready), rest = left.filter((r) => !r.ready), done = rows.filter((r) => r.need === null && r.line.checked && r.line.source_ids.length);
  const fresh = left.filter((r) => !r.fact), stopped = job?.kind === 'facts' && ['failed', 'limited', 'interrupted'].includes(job.state);
  /** 저장이 끝난 뒤에 한다. 남은 문장이 없으면 닫는다 */
  const confirm = async (ids: string[], all: boolean) => {
    setBusy(true);
    await t.settle();
    const many = all ? await act(server.projects[':p'].lines.check.$post({param: {p: t.id}, json: {lines: ids}})) : null, saved = all ? many : await act(server.projects[':p'].lines[':l'].check.$post({param: {p: t.id, l: ids[0]!}}));
    await t.refresh();
    setBusy(false);
    if (!saved) return;
    if (saved.view.lines.some((l) => l.need !== null)) return many ? toast(`문장 ${many.checked}개를 확인했습니다`) : undefined;
    toast('사실 확인을 마쳤습니다. 더빙 목소리를 선택해 주세요');
    onClose();
  };
  const fix = async (id: string, text: string) => { setBusy(true); if (await t.editLines((all) => all.map((l) => (l.id === id ? {...l, text} : l)))) toast('문장을 고쳤습니다. 고친 문장은 다시 확인해 주세요', t.undo); setBusy(false); };
  const find = (lines?: string[]) => t.run('facts', lines ? {lines} : {});
  const why = ({need, line, fact}: (typeof rows)[number]) => (need === 'source' ? '근거가 연결되지 않은 문장입니다. 대본에서 근거를 연결하거나 문장을 고쳐 주세요.'
    : need === 'fix' ? (reviews.script?.issues ?? []).filter((i) => i.target_id === line.id && i.severity === 'must_fix' && i.closed === null).map((i) => i.reason).join(' ') : fact?.reason);
  /** 다시 찾을 것: 맞지 않거나, 맞지만 믿을 만한 근거가 없는 문장 */
  const again = rest.filter((r) => r.fact && (r.fact.verdict !== 'right' || r.need === 'check')).map((r) => r.line.id);
  const row = (r: (typeof rows)[number]) => {
    const {line, number, need, fact} = r, found = fact?.sources.length ? fact.sources : cardsOf(t.data, line.id);
    return (
      <tr key={line.id}>
        <td>{number}</td>
        <td><b>{line.text}</b><p className={css.verdict}>{need === 'source' || need === 'fix' ? <span className={cx(ui.tag, ui.tagBad)}>{need === 'source' ? '근거 필요' : '수정 필요'}</span> : <Verdict fact={fact} />}<Weak of={found} /></p>{why(r) && <p className={ui.s}>{why(r)}</p>}{!fact && t.data.project.origin?.recheck.includes(line.id) && <p className={ui.s}>{CUT}</p>}{fact?.fix && <p className={css.fix}>{fact.fix}</p>}</td>
        <td>{found.length ? found.map((s) => <Evidence key={`${s.url}${s.quote}`} of={s} />) : <span className={ui.s}>근거로 쓸 주소가 없습니다</span>}</td>
        <td>
          {need === 'check' && <Button size="small" icon="check" disabled={busy} onClick={() => confirm([line.id], false)}>확인 완료</Button>}
          {need !== null && fact?.fix && <Button size="small" disabled={off} onClick={() => fix(line.id, fact.fix!)}>제안대로 수정</Button>}
          <Button size="small" icon="pen" onClick={() => onOpen(line.id)}>{need === null ? '대본에서 보기' : '직접 수정'}</Button>
        </td>
      </tr>
    );
  };
  const table = (name: string, list: typeof rows) => <table className={css.list} aria-label={name}><thead><tr><th /><th>대본의 문장과 AI 판정</th><th>근거의 원문과 주소</th><th /></tr></thead><tbody>{list.map(row)}</tbody></table>;
  return (
    <Dialog title="사실 확인" width={1120} onClose={onClose} foot={running
      ? <><Button icon="x" onClick={t.stop}>중지</Button><Spinner /><span className={ui.s} style={{alignSelf: 'center'}}>창을 닫아도 계속 진행됩니다</span></>
      : <>
        {ready.length > 0 && <Button look="primary" icon="check" disabled={off} onClick={() => confirm(ready.map((r) => r.line.id), true)}>모두 확인 {ready.length}개</Button>}
        {fresh.length > 0 && <Button look={ready.length ? undefined : 'primary'} icon="search" disabled={off} onClick={() => find()}>AI로 근거 찾기 {fresh.length}개</Button>}
        <Button onClick={onClose}>닫기</Button>
      </>}>
      {running ? <Notice icon="search" title="문장마다 믿을 만한 근거를 찾고 있습니다">{job!.step}{job!.total > 0 && `, 문장 ${job!.total}개 중 ${job!.done}개 완료`}</Notice>
        : stopped && fresh.length > 0 ? <Notice tone="bad" icon="warn" title={job.error?.message ?? '작업실이 꺼져 중간에 멈췄습니다'}>{job.error?.next} 끝난 문장은 저장되어 있어 남은 문장만 이어서 확인합니다.</Notice>
        : fresh.length === left.length && left.length > 0 ? <Notice icon="search" title="AI가 문장마다 웹에서 근거를 찾습니다">공공기관, 공식 사이트, 학술 자료를 먼저 찾고, 주소를 열어 같은 글이 있는지 확인합니다. {note}</Notice>
        : !left.length ? <Notice icon="check" title="모든 문장을 확인했습니다">아래에서 문장마다 근거를 다시 볼 수 있습니다.</Notice> : null}
      {rest.length > 0 && <section className={css.group}><div className={part.row}><h2>직접 확인할 문장 {rest.length}개</h2><span className={ui.s}>모두 확인에 들어가지 않습니다</span><span className={ui.gap} />{!running && again.length > 0 && <Button size="small" icon="redo" disabled={off} onClick={() => find(again)}>근거 다시 찾기</Button>}</div>{table('직접 확인할 문장', rest)}</section>}
      {ready.length > 0 && <section className={css.group}><div className={part.row}><h2>근거와 맞는 문장 {ready.length}개</h2><span className={ui.s}>믿을 만한 곳의 주소를 열어 같은 글이 있는 것을 확인했습니다</span></div>{table('근거와 맞는 문장', ready)}</section>}
      {done.length > 0 && <details className={css.group} open={!left.length}><summary><b>확인 완료 {done.length}개</b></summary>{table('확인 완료', done)}</details>}
      {!rows.some((r) => r.need !== null || r.line.source_ids.length) && <p><Icon name="check" /> 확인할 사실이 없는 대본입니다.</p>}
    </Dialog>
  );
}

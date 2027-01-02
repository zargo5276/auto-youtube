import {useState} from 'react';
import {ITEMS, supplyOf, type Field, type Supply} from '../../brief.ts';
import {LIMITS} from '../../look.ts';
import {EXAMPLE, END, plain} from '../example.ts';
import type {Format} from '../../schema.ts';
import {averageSeconds, CHARS_PER_SECOND} from '../../style.ts';
import {act, server, type ProjectData} from '../api.ts';
import {EmptyStrip, ProjectFrame} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {Bones, FieldChips, part, SourceDialog, SOURCES} from '../parts.tsx';
import {useCurrent, type Tools} from '../project.tsx';
import {Button, comma, cx, Dialog, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import css from './Topic.module.css';

const LENGTHS: Record<Format, {value: number; text: string}[]> = {
  long: [{value: 30, text: '약 30초'}, {value: 300, text: '약 5분'}, {value: 600, text: '약 10분'}, {value: 960, text: '약 16분'}],
  short: [{value: 30, text: '약 30초'}, {value: 45, text: '약 45초'}, {value: 60, text: '약 1분'}],
};

/** 주제를 정하고 세부 정하기로 간다. 다른 주제로 받은 추천이 없으면 새로 받는다 */
async function decide(t: Tools, topic = t.project.topic) {
  if (topic !== t.project.topic) t.change({topic}, 0);
  await t.settle();
  await t.refresh();
  const {project: {brief}, view} = t.now();
  if (!brief || (view.stale.brief && ITEMS.some((i) => !brief[i].locked))) void t.help('brief', {task: 'brief'});
  t.go('brief');
}

/** 주제를 적거나 추천받는 화면. 빈칸이어도 추천한다 */
export function Topic() {
  const t = useCurrent(), {topic, target_seconds, brief} = t.project, count = Math.round(target_seconds / averageSeconds(t.project)), {research, view} = t.data, known = research.directions.length > 0 && !view.stale.research, /** 홈에서 이미 주제를 적고 왔으면 같은 것을 다시 묻지 않는다 */ [given] = useState(topic.trim() !== '');
  return (
    <ProjectFrame plan={<EmptyStrip seconds={target_seconds} count={count} />}
      action={known ? <Button look="primary" onClick={() => t.go('directions')}>이야기 방향 보기</Button> : brief && !view.stale.brief && topic.trim() ? <Button onClick={() => t.go('brief')}>세부 정하기 보기</Button> : undefined}>
      <div className={part.work} style={{height: '100%'}}><div className={css.page}>
        <h2 className={part.title}>{given ? '주제와 길이를 정해 주세요' : '어떤 영상을 만들까요?'}</h2>
        <div className={css.monitor}><MonitorSlot /></div>
        <Form count={count} />
        <IdeaList />
      </div></div>
    </ProjectFrame>
  );
}

function Form({count}: {count: number}) {
  const t = useCurrent(), {project: {topic, detail, format, target_seconds}, change} = t, [fields, setFields] = useState<Field[]>([]), [open, setOpen] = useState<'source' | 'paste' | 'original' | null>(null), {original} = t.data.project;
  const busy = t.busy !== null, asked = t.data.project.ideas.some((x) => !x.hidden && !x.spare), mine = t.data.research.pages.filter((p) => p.by === 'user');
  const pickFormat = (next: Format) => change({format: next, target_seconds: LENGTHS[next].some((l) => l.value === target_seconds) ? target_seconds : 30}, 0);
  return (
    <>
      <div className={css.box}>
        <label><span className={css.only}>주제나 관심 있는 것</span><textarea id="topic" rows={1} maxLength={LIMITS.brief} placeholder="주제나 관심 있는 것. 비워 두어도 추천합니다" value={topic} onChange={(e) => change({topic: e.target.value.replace(/\n/g, ' ')})} /></label>
        <label><span className={css.only}>상세 내용</span><textarea id="detail" className={css.detail} rows={1} placeholder="상세 내용(선택). 꼭 넣고 싶은 이야기, 결말, 말투를 적으면 세부 항목에 채웁니다" value={detail} onChange={(e) => change({detail: e.target.value})} /></label>
      </div>
      <div className={css.fields}>
        <Segmented label="영상 형식" value={format} onChange={pickFormat} options={[{value: 'long', text: '가로 영상', icon: 'land'}, {value: 'short', text: '세로 쇼츠', icon: 'port'}]} />
        <Segmented label="영상 길이" value={target_seconds} onChange={(next) => change({target_seconds: next}, 0)} options={LENGTHS[format]} />
        <span className={ui.s}>장면 약 {count}개, 대본 약 {comma(Math.round((target_seconds * CHARS_PER_SECOND) / 10) * 10)}자</span><span className={ui.gap} />
        {original && <Button look="ghost" onClick={() => setOpen('original')}>다듬기 전의 글 보기</Button>}<Button icon="file" onClick={() => setOpen('source')}>참고할 글 추가</Button><Button icon="copy" onClick={() => setOpen('paste')}>대본 붙여넣기</Button>
        <Button look={topic.trim() ? 'primary' : undefined} disabled={!topic.trim() || busy} onClick={() => decide(t)}>이 주제로 정하기</Button>
      </div>
      {mine.length > 0 && <p className={ui.s} style={{marginTop: 10}}>참고할 글 {mine.length}개: {mine.map((p) => p.title).join(', ')}</p>}
      <div className={css.asking}><h2>주제 추천</h2><FieldChips picked={fields} onChange={setFields} /><span className={ui.gap} />
        {t.busy === 'ideas' ? <Spinner /> : null}<Button icon={asked ? 'again' : undefined} look={topic.trim() || asked ? undefined : 'primary'} disabled={busy} onClick={() => t.help('ideas', {task: 'ideas', fields})}>{asked ? '다시 추천받기' : '주제 추천받기'}</Button></div>
      {open === 'source' && <SourceDialog onClose={() => setOpen(null)} />}
      {open === 'original' && original && <Dialog title="다듬기 전의 글" width={560} onClose={() => setOpen(null)} foot={<Button look="primary" onClick={() => setOpen(null)}>확인</Button>}><p>AI와 다듬기 전에 직접 적은 글입니다.</p><h3 className={ui.label}>주제</h3><p style={{whiteSpace: 'pre-wrap'}}>{original.topic || '비어 있음'}</p><h3 className={ui.label}>상세 내용</h3><p style={{whiteSpace: 'pre-wrap'}}>{original.detail || '비어 있음'}</p></Dialog>}
      {open === 'paste' && <Paste onClose={() => setOpen(null)} />}
    </>
  );
}

/* ───────── 추천 주제 ───────── */

type Idea = ProjectData['project']['ideas'][number];
export function IdeaList({short}: {/** 자료가 모자란 화면. 여기에서 바로 추천받는다 */ short?: boolean}) {
  const t = useCurrent(), ideas = t.data.project.ideas.filter((x) => !x.hidden && !x.spare), asking = t.busy === 'ideas', failed = t.trouble && ['ideas', 'count'].includes(t.trouble.json.task) ? t.trouble : null;
  const full = ideas.length >= LIMITS.ideas;
  return (
    <section aria-label="추천 주제" className={css.list}>
      {short ? <div className={part.row}><h2>자료를 찾기 쉬운 비슷한 주제</h2><span className={ui.gap} />{asking ? <Spinner /> : <Button icon={ideas.length ? 'again' : 'search'} disabled={t.busy !== null} onClick={() => t.help('ideas', {task: 'ideas'})}>{ideas.length ? '다시 추천받기' : '주제 추천받기'}</Button>}</div>
        : ideas.length > 0 && <p className={ui.s}><b>추천 주제 {ideas.length}개</b> {ideas[0]!.from}에서 골랐습니다. 이미 만든 영상은 빠집니다.</p>}
      {failed && <div style={{marginTop: 12}}><Notice tone="ask" icon="warn" title={failed.message}>{failed.next}<div style={{marginTop: 8}}><Button size="small" icon="again" disabled={t.busy !== null} onClick={() => t.help(failed.name, failed.json)}>다시 요청</Button></div></Notice></div>}
      {asking && <p className={cx(ui.m, css.waiting)}>주제를 고르고 있습니다. 보통 1분 안에 나오고, 이어서 자료의 양을 확인합니다.</p>}
      {ideas.length > 0 ? <><div className={css.ideas}>{ideas.map((x) => <Card key={x.topic} idea={x} full={full} />)}</div>
        {full && <p className={ui.s} style={{marginTop: 12}} role="status">추천 주제는 {LIMITS.ideas}개까지 둘 수 있어 “이런 주제 더 보기”를 쓸 수 없습니다. 관심 없는 주제를 빼거나 “다시 추천받기”를 눌러 주세요.</p>}
        <p className={ui.s} style={{marginTop: 12}}>자료의 양은 무료 사진과 영상을 실제로 검색해 어림한 개수를 이 영상의 장면 수와 비교해 정합니다. 확인하지 못하면 “확인 안 됨”이라고 적습니다.</p></>
        : asking ? <div className={css.ideas} aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={css.idea}><div className={css.pick}><span className={cx(part.thumb, part.waiting, css.picture)} /><span><Bones widths={['80%', '60%', '90%']} /></span></div></div>)}</div>
        : !short && !failed && <Example />}
    </section>
  );
}

/** 추천을 받기 전의 빈자리. 완성한 예시가 어떻게 짜여 있는지 보여 준다 */
const SHOWN = 10;
const Example = () => (
  <div className={css.example}>
    <h3>예시 영상은 이렇게 짜여 있습니다</h3>
    <p>“우주로 간 샌드위치”, 가로 {Math.round(END)}초. {EXAMPLE.length}장면 가운데 앞의 {SHOWN}장면입니다.</p>
    <ol>{EXAMPLE.slice(0, SHOWN).map((s) => <li key={s.from}><img src={s.picture} alt="" width={240} height={135} loading="lazy" /><p>{plain(s.say)}</p><small>{s.source}</small></li>)}</ol>
  </div>
);

const AMOUNT: Record<Supply, [string, number]> = {many: ['자료 많음', 3], some: ['자료 보통', 2], few: ['자료 적음', 1], unknown: ['자료 확인 안 됨', 0]};
const STATE = {no_key: 'API 키 없음', busy: '바빠서 확인 못 함', failed: '연결하지 못함', wait: '확인 안 됨'};
function Card({idea: x, full}: {idea: Idea; /** 추천 주제를 더 둘 자리가 없다 */ full: boolean}) {
  const t = useCurrent(), busy = t.busy !== null, {supply, found} = supplyOf(x.looks, t.data.view.scenes), more = `more-${x.topic}`, count = `count-${x.topic}`, counting = t.data.view.counting.includes(x.topic) || t.busy === count, [name, level] = AMOUNT[supply];
  const detail = x.looks.map((l) => `${SOURCES[l.source]} “${l.q}” ${l.total === null ? (STATE[l.state as keyof typeof STATE] ?? STATE.wait) : `약 ${comma(l.total)}개`}`).join('\n');
  const hide = async () => { const extra = t.now().project.ideas.some((i) => i.spare && !i.hidden); if (await t.hideIdea(x.topic)) toast(extra ? '이 주제를 빼고 다른 주제로 채웠습니다. 다음 추천에도 나오지 않습니다' : '이 주제를 뺐습니다. “다시 추천받기”를 누르면 다른 주제가 나옵니다', t.undo); };
  return (
    <article className={css.idea} aria-label={x.topic}>
      <button type="button" className={css.pick} disabled={busy} onClick={() => decide(t, x.topic)}>
        <span className={cx(part.thumb, css.picture, counting && !x.thumb && part.waiting)}>{x.thumb && <img className={part.came} src={`/api/media/${t.id}/idea/${x.thumb}`} alt="" />}</span>
        <span><b>{x.topic}</b><span>{x.question}</span><small>보여 줄 것: {x.shows}</small></span>
      </button>
      <footer>
        {counting ? <span className={css.amount}><Spinner told /> 자료 확인 중</span>
          : <span className={css.amount} title={detail}>{level > 0 && [1, 2, 3].map((i) => <i key={i} className={i <= level ? css.filled : undefined} />)}{name}{supply !== 'unknown' && `, 약 ${comma(found)}개`}</span>}
        {supply === 'unknown' && !counting && <Button look="ghost" size="small" disabled={busy} aria-label={`${x.topic}, 자료 다시 확인`} onClick={() => t.help(count, {task: 'count', topic: x.topic})}>다시 확인</Button>}
        <span className={ui.gap} />
        {t.busy === more ? <Spinner /> : <Button look="ghost" size="small" disabled={busy || full} aria-label={`${x.topic}, 이런 주제 더 보기`} onClick={() => t.help(more, {task: 'ideas', like: x.topic})}>이런 주제 더 보기</Button>}
        <Button look="ghost" size="small" disabled={busy} aria-label={`${x.topic}, 관심 없음`} onClick={hide}>관심 없음</Button>
      </footer>
    </article>
  );
}

function Paste({onClose}: {onClose: () => void}) {
  const t = useCurrent(), [text, setText] = useState('');
  const start = async () => {
    await t.settle();
    if (!(await act(server.projects[':p'].paste.$post({param: {p: t.id}, json: {text}})))) return;
    await t.refresh();
    t.go('script');
    toast('붙여넣은 대본을 열었습니다. 숫자가 있는 문장은 근거를 연결해 주세요');
  };
  return (
    <Dialog title="대본 붙여넣기" width={640} onClose={onClose} foot={<><Button look="primary" icon="check" disabled={!text.trim()} onClick={start}>이 대본으로 시작</Button><Button onClick={onClose}>취소</Button></>}>
      <p>이미 써 둔 대본이 있으면 조사와 구성을 건너뛰고 대본 단계에서 시작합니다. 문장은 고치지 않고 장면만 나눕니다.{t.data.script.lines.length > 0 && ' 지금 있는 대본은 새 대본으로 바뀝니다.'}</p>
      <textarea className={ui.input} rows={8} style={{marginTop: 12}} autoFocus aria-label="대본" placeholder="대본을 붙여넣으세요" value={text} onChange={(e) => setText(e.target.value)} />
    </Dialog>
  );
}

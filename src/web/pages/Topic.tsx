import {useState} from 'react';
import type {Format} from '../../schema.ts';
import {LAYOUTS} from '../../video/template.ts';
import {averageSeconds, CHARS_PER_SECOND} from '../../style.ts';
import {act, server} from '../api.ts';
import {EmptyStrip, ProjectFrame} from '../frame.tsx';
import {Ask, part, SourceDialog} from '../parts.tsx';
import {useCurrent} from '../project.tsx';
import {Button, comma, cx, Dialog, Icon, Segmented, Spinner, toast, ui} from '../ui.tsx';
import {Sample} from '../film.tsx';
import css from './Topic.module.css';

const LENGTHS: Record<Format, {value: number; text: string}[]> = {
  long: [{value: 30, text: '약 30초'}, {value: 300, text: '약 5분'}, {value: 600, text: '약 10분'}, {value: 960, text: '약 16분'}],
  short: [{value: 30, text: '약 30초'}, {value: 45, text: '약 45초'}, {value: 60, text: '약 1분'}],
};

/** 주제를 적는 화면. refine이면 오른쪽에 AI 제안이 나온다 */
export function Topic({refine}: {refine?: boolean}) {
  const t = useCurrent(), {topic, target_seconds, style} = t.project, count = Math.round(target_seconds / averageSeconds(style)), again = t.data.research.directions.length > 0 && !t.data.view.stale.research;
  const start = async () => { if (await t.run('research')) t.go('directions'); };
  return (
    <ProjectFrame strip={<EmptyStrip seconds={target_seconds} count={count} />}
      action={again ? <Button look="primary" onClick={() => t.go('directions')}>이야기 방향 보기</Button> : <Button look="primary" icon="search" disabled={!topic.trim() || t.running !== null} onClick={start}>자료 조사 시작</Button>}>
      <div className={css.two}>
        <div className={part.work}>
          <div className={css.form}>
            <h1>{refine ? 'AI와 주제 다듬기' : '어떤 영상을 만들까요?'}</h1>
            <Form rows={refine ? 1 : 2} />
            {refine ? <Understood /> : <Extras />}
          </div>
        </div>
        {refine ? <Suggestions /> : <Preview count={count} />}
      </div>
    </ProjectFrame>
  );
}

function Form({rows}: {rows: number}) {
  const {project: {topic, detail, format, target_seconds}, change} = useCurrent();
  const pickFormat = (next: Format) => change({format: next, target_seconds: LENGTHS[next].some((l) => l.value === target_seconds) ? target_seconds : 30}, 0);
  return (
    <div className={css.box}>
      <label htmlFor="topic">주제</label>
      <textarea id="topic" rows={rows} placeholder="예: 우주에 몰래 가져간 샌드위치" value={topic} onChange={(e) => change({topic: e.target.value})} />
      <label htmlFor="detail">상세 내용 <span className={ui.s}>선택</span></label>
      <textarea id="detail" className={css.detail} rows={4} placeholder="꼭 넣고 싶은 이야기, 결론, 말투를 자유롭게 적어 주세요" value={detail} onChange={(e) => change({detail: e.target.value})} />
      <div className={css.options}>
        <Segmented label="영상 형식" value={format} onChange={pickFormat} options={[{value: 'long', text: '가로 영상', icon: 'land'}, {value: 'short', text: '세로 쇼츠', icon: 'port'}]} />
        <Segmented label="영상 길이" value={target_seconds} onChange={(next) => change({target_seconds: next}, 0)} options={LENGTHS[format]} />
      </div>
    </div>
  );
}

function Extras() {
  const t = useCurrent(), [open, setOpen] = useState<'source' | 'paste' | null>(null), empty = !t.project.topic.trim(), mine = t.data.research.pages.filter((p) => p.by === 'user');
  const refine = () => {
    t.go('refine');
    if (!t.data.project.suggestions.length) void t.help('topic', {task: 'topic'});
  };
  return (
    <>
      <div className={part.row} style={{marginTop: 12}}>
        <Button disabled={empty} onClick={refine}>AI와 다듬기</Button><span className={ui.gap} />
        <Button look="ghost" icon="file" onClick={() => setOpen('source')}>참고할 글 추가</Button><Button look="ghost" icon="copy" onClick={() => setOpen('paste')}>대본 붙여넣기</Button>
      </div>
      {mine.length > 0 && <p className={ui.s} style={{marginTop: 10}}>참고할 글 {mine.length}개: {mine.map((p) => p.title).join(', ')}</p>}
      <Ideas />
      {open === 'source' && <SourceDialog onClose={() => setOpen(null)} />}
      {open === 'paste' && <Paste onClose={() => setOpen(null)} />}
    </>
  );
}

/** 추천 주제. Claude를 부르므로 누를 때만 받는다 */
export function Ideas({title = '추천 주제', note}: {title?: string; note?: string}) {
  const t = useCurrent(), [ideas, setIdeas] = useState<{topic: string; reason: string}[]>([]), busy = t.busy === 'ideas', empty = !t.project.topic.trim();
  const get = async () => { const made = await t.help('ideas', {task: 'ideas'}); if (made?.ideas) setIdeas(made.ideas); };
  if (empty && !ideas.length) return <p className={ui.s} style={{marginTop: 22}}>주제를 입력하면 내용에 맞는 추천 주제를 받을 수 있습니다.</p>;
  return (
    <div className={part.field}>
      <div className={part.row}><b>{title}</b><span className={ui.gap} />{busy ? <Spinner /> : <Button look="ghost" size="small" icon={ideas.length ? 'redo' : 'list'} onClick={get}>{ideas.length ? '다른 주제 추천' : '추천 받기'}</Button>}</div>
      <p className={ui.s}>{note ?? '입력한 주제에서 AI가 떠올린 다른 주제입니다. 이미 만든 영상은 나오지 않습니다.'}</p>
      <div className={css.ideas}>{ideas.map((x) => (
        <button key={x.topic} type="button" onClick={() => { t.change({topic: x.topic}, 0); t.go('topic'); }}><b>{x.topic}</b><span className={ui.s}>{x.reason}</span></button>
      ))}</div>
    </div>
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

function Preview({count}: {count: number}) {
  const t = useCurrent(), {format, target_seconds, style} = t.project, {template} = t.data;
  return (
    <aside className={css.stage}>
      <div className={css.head}><Icon name="frame" /><span>영상 템플릿: {LAYOUTS[template.layout].name}</span></div>
      <div className={css.fit}><Sample template={template} project={t.id} caption="자막이 이 자리에 나옵니다" orientation={format === 'short' ? 'portrait' : 'landscape'} className={format === 'short' ? css.tall : css.wide} /></div>
      <div className={css.facts}>
        <p>로고, 자막 모양, 화면 배치는 이 템플릿을 따릅니다.</p>
        <dl className={cx(ui.facts)}>
          <dt>장면 수</dt><dd>약 {count}개, 평균 {averageSeconds(style).toFixed(1)}초</dd>
          <dt>대본 길이</dt><dd>약 {comma(Math.round((target_seconds * CHARS_PER_SECOND) / 10) * 10)}자</dd>
          <dt>예상 비용</dt><dd>0달러</dd>
        </dl>
        <p>AI 작업은 Claude 구독으로 하고, 나머지는 이 PC에서 합니다.</p>
      </div>
    </aside>
  );
}

/* ───────── AI와 다듬기 ───────── */

function Understood() {
  const t = useCurrent(), {topic, detail, original, understood} = t.project;
  const decide = useDecide(), added = original && detail.startsWith(original.detail) ? detail.slice(original.detail.length).trim() : null;
  return (
    <>
      {original && (original.topic !== topic || original.detail !== detail) && (
        <div className={css.diff}>
          <div className={part.row}><b>바뀐 부분</b><span className={ui.gap} /><Button size="small" icon="undo" onClick={() => decide({reset: true})}>처음 내용으로 되돌리기</Button></div>
          {original.topic !== topic && <p><span className={ui.s}>주제</span> <del>{original.topic}</del> <ins>{topic}</ins></p>}
          {original.detail !== detail && <p><span className={ui.s}>상세</span> {added === null && <del>{original.detail}</del>} <ins>{added ?? detail}</ins></p>}
        </div>
      )}
      {understood && (
        <div className={css.understood}>
          <h3>AI는 이렇게 이해했습니다</h3>
          <dl><dt>자료 검색에 쓰는 내용</dt><dd>{understood.search.join(', ')}</dd><dt>대본에만 쓰는 의견</dt><dd>{understood.opinions.join(', ') || '없음'}</dd></dl>
          <p className={ui.s}>내 의견은 검색어로 보내지 않습니다.</p>
        </div>
      )}
    </>
  );
}

function useDecide() {
  const {id, settle, refresh} = useCurrent();
  return async (json: {at: number; state: 'open' | 'applied' | 'skipped'} | {reset: true}) => {
    await settle();
    await act(server.projects[':p'].suggestions.$patch({param: {p: id}, json}));
    await refresh();
  };
}

function Suggestions() {
  const t = useCurrent(), {suggestions} = t.data.project, busy = t.busy === 'topic', decide = useDecide();
  return (
    <aside className={cx(part.pane, part.right)}>
      <div className={part.head}><h2>AI 제안</h2><span className={ui.gap} />{busy ? <Spinner /> : <Button look="ghost" size="small" icon="redo" disabled={!t.project.topic.trim()} onClick={() => t.help('topic', {task: 'topic'})}>다시 제안 받기</Button>}<Button look="ghost" size="small" onClick={() => t.go('topic')}>닫기</Button></div>
      <div className={part.scroll}>
        {!suggestions.length && <p className={ui.s}>{busy ? '주제를 읽고 고칠 점을 찾고 있습니다.' : '아직 받은 제안이 없습니다. 다시 제안 받기를 누르거나 아래에 원하는 점을 적어 주세요.'}</p>}
        {suggestions.map((x, at) => (
          <div key={at} className={cx(css.card, x.state !== 'open' && css.decided)}>
            {x.request && x.request !== suggestions[at - 1]?.request && <p className={part.request}>{x.request}</p>}
            <p>{x.reason}</p>
            <div className={css.change}><span className={ui.s}>{x.field === 'topic' ? '주제를 이렇게 바꿉니다' : '상세 내용에 추가합니다'}</span><br />{x.text}</div>
            <div className={part.row} style={{marginTop: 9}}>
              {x.state === 'open' ? <><Button look="primary" size="small" icon="check" onClick={() => decide({at, state: 'applied'})}>적용</Button><Button size="small" onClick={() => decide({at, state: 'skipped'})}>건너뛰기</Button></>
                : x.state === 'applied' ? <><span className={cx(ui.tag, ui.tagGood)}><Icon name="check" />적용함</span><span className={ui.gap} /><Button look="ghost" size="small" icon="undo" onClick={() => decide({at, state: 'open'})}>되돌리기</Button></>
                : <><span className={ui.s}>건너뜀</span><span className={ui.gap} /><Button look="ghost" size="small" onClick={() => decide({at, state: 'open'})}>다시 보기</Button></>}
            </div>
          </div>
        ))}
      </div>
      <div className={part.foot}><Ask placeholder="예: 어린이도 이해할 수 있게" busy={busy} onSend={(request) => t.help('topic', {task: 'topic', request})} /></div>
    </aside>
  );
}

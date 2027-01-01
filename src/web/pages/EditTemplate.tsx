import {useState} from 'react';
import {useLocation} from 'wouter';
import {diffs, LIMITS} from '../../look.ts';
import {act, client, server, useTemplates, type Template} from '../api.ts';
import {Sample, templateImages} from '../film.tsx';
import {part} from '../parts.tsx';
import {Button, cx, Dialog, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {Section, Warn, type Editing} from './editing.tsx';

/** 템플릿: 바꾸기 전에 달라질 것을 보이고, 이 영상의 모양을 템플릿으로 저장한다 */
export function TemplatePanel({e, trying, setTrying, own}: {e: Editing; trying: Template | null; setTrying: (t: Template | null) => void; own: number}) {
  const [, go] = useLocation(), {t, off} = e, {edit, view} = t.data, {data} = useTemplates(), all = data?.templates ?? [], now = all.find((x) => x.id === edit.template?.id), moved = diffs(edit.base, edit.look), [naming, setNaming] = useState(false), changes = trying && diffs(edit.look, trying.look), newer = now ? diffs(edit.base, now.look) : [];
  const save = async (json: {project: string; name: string} | {project: string; into: string}) => { await t.settle(); const made = await act(server.templates.$post({json})); if (!made) return; client.setQueryData(['templates'], {templates: made.templates, used: made.used}); await t.refresh(); setNaming(false); toast('템플릿으로 저장했습니다. 다른 영상에서도 고를 수 있습니다'); };
  const apply = async () => { const n = view.board.length; if (await t.applyTemplate(trying!.id)) { setTrying(null); toast(`${n}개 장면에 적용했습니다`, t.undo); } };
  return (
    <>
      {trying && <Section title={`“${trying.name}”${trying.id === edit.template?.id ? '의 바뀐 값 적용하기' : '으로 바꾸기'}`}>
        <p>{changes!.length ? <><b>{changes!.length}가지</b>가 달라집니다: {changes!.join(', ')}</> : '지금 모양과 같습니다'}</p>
        <p className={ui.s} style={{marginTop: 4}}>{own > 0 && `따로 정한 장면 ${own}개는 그대로 둡니다. `}가운데에서 바뀔 모습을 확인하세요.</p>
        <div className={css.buttons}><Button look="primary" disabled={off} onClick={apply}>{view.board.length}개 장면에 적용</Button><Button onClick={() => setTrying(null)}>취소</Button></div>
      </Section>}
      <Section title="템플릿 고르기">
        <div role="radiogroup" aria-label="템플릿" className={css.templates}>{all.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={(trying?.id ?? edit.template?.id) === x.id} onClick={() => setTrying(x.id === edit.template?.id ? null : x)}><Sample look={x.look} images={templateImages(x.id)} caption="로켓은 그 빵까지 싣고 떠올랐습니다." /><span><b>{x.name}</b>{x.id === edit.template?.id && <span className={cx(ui.tag, ui.tagGood)}>사용 중</span>}<small>{x.say || '내가 저장한 템플릿'}</small></span></button>
        ))}</div>
        <BrokenTemplates list={data?.broken} />
        <div className={css.buttons}><Button icon="plus" onClick={async () => { await t.settle(); go(`/template/new?p=${t.id}`); }}>템플릿 추가</Button></div>
      </Section>
      {newer.length > 0 && !trying && <Section title="템플릿이 바뀌었습니다"><p>이 영상에 쓴 뒤로 “{now!.name}”의 {newer.join(', ')} 값이 바뀌었습니다.</p><div className={css.buttons}><Button disabled={off} onClick={() => setTrying(now!)}>바뀐 템플릿 보기</Button></div></Section>}
      <Section title="템플릿과 달라진 점">
        <p>{moved.length ? moved.join(', ') : '없음. 템플릿 값을 그대로 쓰고 있습니다'}</p>
        <div className={css.buttons}><Button icon="undo" disabled={!moved.length || off} onClick={() => e.setLook(edit.base)}>템플릿 값으로 되돌리기</Button><Button icon="plus" disabled={off} onClick={() => setNaming(true)}>새 템플릿으로 저장</Button>{now && !now.basic && moved.length > 0 && <Button disabled={off} onClick={() => save({project: t.id, into: now.id})}>“{now.name}”에 덮어쓰기</Button>}</div>
        <p className={ui.s} style={{marginTop: 8}}>템플릿을 나중에 고쳐도 이 영상은 바뀌지 않습니다.</p>
      </Section>
      {naming && <NameDialog title="새 템플릿으로 저장" note="지금 영상의 자막, 움직임, 전환, 색감, 로고를 저장합니다. 장면마다 따로 정한 것은 넣지 않습니다." onClose={() => setNaming(false)} onSave={(name) => save({project: t.id, name})} />}
    </>
  );
}

/** 읽을 수 없는 템플릿. 나머지는 그대로 고를 수 있다 */
export const BrokenTemplates = ({list = []}: {list?: {id: string; name: string; message: string}[]}) => (list.length ? <Warn><b>읽을 수 없는 템플릿 {list.length}개를 목록에서 뺐습니다</b><span className={css.small}>{list.map((x) => `“${x.name}”: ${x.message}`).join('. ')}. 파일은 지우지 않았습니다.</span></Warn> : null);

export function NameDialog({title, note, first = '', onClose, onSave}: {title: string; note?: string; first?: string; onClose: () => void; onSave: (name: string) => Promise<unknown>}) {
  const [name, setName] = useState(first), [busy, setBusy] = useState(false), ok = name.trim() !== '' && !busy, save = async () => { if (!ok) return; setBusy(true); await onSave(name.trim()); setBusy(false); };
  return (
    <Dialog title={title} onClose={onClose} foot={<><Button look="primary" disabled={!ok} onClick={save}>저장</Button><Button onClick={onClose}>취소</Button></>}>
      {note && <p>{note}</p>}
      <label className={part.field} style={{marginTop: note ? 14 : 0}}><b>이름</b><input className={ui.input} autoFocus maxLength={LIMITS.name} placeholder="예: 우리 채널" value={name} onChange={(x) => setName(x.target.value)} onKeyDown={(x) => { if (x.key === 'Enter' && !x.nativeEvent.isComposing) void save(); }} /></label>
    </Dialog>
  );
}

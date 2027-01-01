import {useLocation} from 'wouter';
import {LESSONS} from '../youtube.ts';
import {part} from './parts.tsx';
import {useCurrent} from './project.tsx';
import {Button, toast, ui} from './ui.tsx';

/** 참고 유튜브 영상에서 고른 배울 점. 분석은 템플릿 추가와 같은 화면에서 한다 */
const addressOf = (id: string, back: 'directions' | 'outline') => `/template/new?p=${id}&how=youtube&back=${back}`;

export function ReferenceButton() {
  const {id, project: {reference}} = useCurrent(), [, go] = useLocation();
  return <Button size="small" icon="video" onClick={() => go(addressOf(id, 'directions'))}>{reference ? `참고 영상에서 배울 점 ${reference.lessons.length}개` : '참고 영상 분석'}</Button>;
}
export function ReferenceBox() {
  const t = useCurrent(), {reference} = t.project, [, go] = useLocation(), open = () => go(addressOf(t.id, 'outline'));
  if (!reference) return <div className={part.box}><h3>참고 영상</h3><p className={ui.s} style={{marginTop: 2}}>유튜브 영상의 도입과 구성에서 배울 점을 골라 대본에 반영합니다.</p><div style={{marginTop: 8}}><Button size="small" icon="video" onClick={open}>참고 영상 분석</Button></div></div>;
  return (
    <div className={part.box}>
      <h3>참고 영상에서 배울 점</h3><p className={ui.s} style={{marginTop: 2}}><a href={reference.url} target="_blank" rel="noreferrer">{reference.title}</a></p>
      <ul style={{margin: '8px 0', paddingLeft: 18}}>{reference.lessons.map((l) => <li key={l.text}><b>{LESSONS[l.part]}</b> {l.text}</li>)}</ul>
      <p className={ui.s}>다음에 만드는 구성과 대본에 반영하고, 장면 전환 속도는 장면을 나눌 때도 반영합니다.</p>
      <div style={{marginTop: 8, display: 'flex', gap: 8}}><Button size="small" icon="video" onClick={open}>다시 분석</Button><Button size="small" icon="trash" onClick={() => { t.change({reference: null}, 0); toast('배울 점을 뺐습니다', t.undo); }}>빼기</Button></div>
    </div>
  );
}

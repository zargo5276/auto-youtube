import {useState} from 'react';
import {useLocation, useSearch} from 'wouter';
import {rowsOf} from '../../draft.ts';
import {TONES} from '../../look.ts';
import {act, client, server, useTemplates, type Templates as All} from '../api.ts';
import {Sample, SamplePlayer, templateImages} from '../film.tsx';
import {HomeFrame} from '../frame.tsx';
import {part} from '../parts.tsx';
import {Button, cx, Dialog, toast, ui} from '../ui.tsx';
import {BrokenTemplates, NameDialog} from './EditTemplate.tsx';
import css from './Templates.module.css';

const CAPTION = '로켓은 그 빵까지 싣고 떠올랐습니다.';
const FROM = {words: '말로 요청', video: '영상 파일에서 측정', youtube: '유튜브 링크에서 어림'} as const;
/** 영상 템플릿 목록. 만든 영상은 여기서 무엇을 해도 바뀌지 않는다 */
export function Templates() {
  const {data} = useTemplates(), [, go] = useLocation(), added = new URLSearchParams(useSearch()).get('template'), [picked, setPicked] = useState<string | null>(added), [asking, setAsking] = useState<'name' | 'remove' | null>(null);
  if (!data) return <HomeFrame title="영상 템플릿">{null}</HomeFrame>;
  const t = data.templates.find((x) => x.id === picked) ?? data.templates.find((x) => x.id === data.used)!, images = templateImages(t.id), param = {t: t.id};
  const keep = async (res: Promise<All | undefined>, said: string) => { const made = await res; if (made) { client.setQueryData(['templates'], made); toast(said); } setAsking(null); };
  return (
    <HomeFrame title="영상 템플릿" action={<Button look="primary" icon="plus" onClick={() => go('/template/new')}>템플릿 추가</Button>}>
      <div className={css.page}>
        <div className={part.work} data-sheet="">
          {data.broken.length > 0 && <div className={css.broken}><BrokenTemplates list={data.broken} /></div>}
          <div className={css.grid} role="radiogroup" aria-label="영상 템플릿">{data.templates.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={x.id === t.id} onClick={() => setPicked(x.id)}><Sample look={x.look} images={templateImages(x.id)} caption={CAPTION} /><b>{x.name}</b>{data.used === x.id && <span className={cx(ui.tag, ui.tagGood)}>새 영상의 기본</span>}{!x.basic && <span className={ui.tag}>내 템플릿</span>}<small>{x.say || `자막은 ${rowsOf(x.look)[0]![1]}, 색감은 ${TONES[x.look.tone]}`}</small></button>
          ))}</div>
          <p className={cx(ui.s, css.how)}>만든 영상의 모양을 템플릿으로 남기려면 그 영상의 편집 단계에서 “새 템플릿으로 저장”을 누르세요.</p>
        </div>
        <aside className={cx(part.pane, part.right)} aria-label="템플릿 내용">
          <div className={part.head}><h2>{t.name}</h2></div>
          <div className={part.scroll}>
            <div className={css.pair} key={t.id}><div className={ui.sample} data-film><SamplePlayer look={t.look} images={images} orientation="landscape" /></div><Sample look={t.look} images={images} caption={CAPTION} orientation="portrait" /></div>
            <dl className={ui.facts}>{[...rowsOf(t.look), ['장면 길이', `평균 ${t.pace_seconds.toFixed(1)}초`], ...(t.from ? [['만든 방법', FROM[t.from.kind]]] : [])].map(([name, value]) => <div key={name} style={{display: 'contents'}}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
            <p className={ui.s} style={{marginTop: 14}}>기본으로 정하면 새로 만드는 영상부터 이 모양으로 시작합니다. 이미 만든 영상은 바뀌지 않습니다.</p>
          </div>
          <div className={part.foot}><Button disabled={data.used === t.id} onClick={() => keep(act(server.templates[':t'].use.$post({param})), `새 영상은 “${t.name}”으로 시작합니다`)}>새 영상의 기본으로</Button>{!t.basic && <><Button onClick={() => setAsking('name')}>이름 바꾸기</Button><Button onClick={() => setAsking('remove')}>삭제</Button></>}</div>
        </aside>
      </div>
      {asking === 'name' && <NameDialog title="이름 바꾸기" first={t.name} onClose={() => setAsking(null)} onSave={(name) => keep(act(server.templates[':t'].$patch({param, json: {name}})), '이름을 바꿨습니다')} />}
      {asking === 'remove' && <Dialog title={`“${t.name}”을 삭제할까요?`} onClose={() => setAsking(null)} foot={<><Button look="primary" onClick={() => keep(act(server.templates[':t'].$delete({param})), '템플릿을 삭제했습니다')}>삭제</Button><Button onClick={() => setAsking(null)}>취소</Button></>}><p>목록에서 사라지고 되돌릴 수 없습니다. 이 템플릿으로 만든 영상은 그대로 있습니다.</p></Dialog>}
    </HomeFrame>
  );
}

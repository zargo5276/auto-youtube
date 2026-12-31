import {averageSeconds, STYLES} from '../../style.ts';
import {EmptyStrip, ProjectFrame} from '../frame.tsx';
import {part} from '../parts.tsx';
import {useCurrent} from '../project.tsx';
import brand from '../styles/brand.jpg';
import caseFile from '../styles/case.jpg';
import hist from '../styles/hist.jpg';
import know from '../styles/know.jpg';
import story from '../styles/story.jpg';
import {Button, cx, Segmented, toast, ui} from '../ui.tsx';
import css from './Style.module.css';

type Name = keyof typeof STYLES;
const PICTURES: Record<Name, string> = {story, hist, case: caseFile, know, brand};
const SHARES = ['실제 사진과 영상', '문서, 지도, 숫자', '참고 화면'];

export function Style() {
  const t = useCurrent(), {style, target_seconds} = t.project, now = STYLES[style.name], average = averageSeconds(style), count = Math.round(target_seconds / average), sum = now.shares.reduce<number>((n, x) => n + x, 0);
  const apply = async () => { await t.settle(); t.go(t.data.state.page); toast(`“${now.name}” 스타일을 저장했습니다`); };
  return (
    <ProjectFrame strip={<EmptyStrip seconds={target_seconds} count={count} started />} action={<Button look="primary" icon="check" onClick={apply}>스타일 적용</Button>}>
      <div className={css.two}>
        <div className={part.work}><div className={css.page}>
          <h1>영상 스타일</h1><p className={ui.m}>고르지 않아도 됩니다. 기본값인 “이야기 해설”로 만들고 언제든 바꿀 수 있습니다.</p>
          <div className={css.cards} role="radiogroup" aria-label="영상 스타일">
            {(Object.keys(STYLES) as Name[]).map((name) => {
              const s = STYLES[name];
              return (
                <button key={name} type="button" role="radio" aria-checked={style.name === name} className={css.card} onClick={() => t.change({style: {...style, name}}, 0)}>
                  <span className={css.picture}><img src={PICTURES[name]} alt="" className={css[name]} /><span>같은 문장을 스타일별로 비교합니다</span></span>
                  <span className={css.text}><b>{s.name}</b>{name === 'story' && <span className={cx(ui.tag, ui.tagGood)}>기본</span>}<span className={ui.s}>{s.about}</span><span className={ui.s}>평균 {s.average}초, {s.transition}</span></span>
                </button>
              );
            })}
          </div>
        </div></div>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>{now.name} 조절</h2></div>
          <div className={part.scroll}>
            <h3 className={ui.label}>장면 전환 속도</h3>
            <Segmented wide label="장면 전환 속도" value={style.pace} options={[{value: 'slow', text: '느리게'}, {value: 'mid', text: '보통'}, {value: 'fast', text: '빠르게'}]} onChange={(pace) => t.change({style: {...style, pace}}, 0)} />
            <div className={part.box}><dl className={ui.facts}><dt>장면 평균 길이</dt><dd>{average.toFixed(1)}초</dd><dt>예상 장면 수</dt><dd>약 {count}개</dd><dt>화면 움직임</dt><dd>{now.motion}</dd><dt>장면 전환</dt><dd>{now.transition}</dd></dl></div>
            <details style={{marginTop: 14}}><summary><b>자료 비중 자세히 보기</b></summary>
              <div className={part.bars}>{SHARES.map((name, i) => { const share = Math.round((now.shares[i]! / sum) * 100); return [<span key={name}>{name}</span>, <div key={`${name}b`}><i style={{width: `${share}%`}} /></div>, <span key={`${name}n`}>{share}%</span>]; })}</div>
              <p className={ui.s} style={{marginTop: 8}}>목표 비중입니다. 맞는 자료가 없으면 억지로 채우지 않습니다.</p>
            </details>
          </div>
          <div className={cx(part.foot, ui.s)}>색감과 자막 모양은 영상 템플릿에서 정합니다</div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

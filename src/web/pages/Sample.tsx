import {Fragment} from 'react';
import {ITEMS, NAMES, type Item} from '../../brief.ts';
import {EXAMPLE} from '../example.ts';
import {clock, ui} from '../ui.tsx';
import css from './Sample.module.css';

/** 아직 아무것도 없는 화면에서 무엇이 나올지 보여 주는 예시. 첫 화면의 예시 영상 이야기로 직접 적은 것이고 AI의 결과가 아니다 */
const Head = ({children}: {children: string}) => <div className={css.head}><span className={ui.tag}>예시</span><p>{children}</p></div>;

/** 첫째가 고른 것이다. parts와 leave_out은 여러 개를 함께 둔다 */
const BRIEF: Record<Item, readonly string[]> = {
  viewer: ['우주 이야기를 처음 듣는 사람', '역사 뒷이야기를 좋아하는 사람', '청소년'],
  angle: ['작은 장난이 규칙을 바꾼 과정', '우주 음식의 역사', '두 조종사의 우정'],
  parts: ['주머니에 넣은 샌드위치', '우주에서 꺼낸 순간', '의회의 반응', '새로 생긴 규칙'],
  leave_out: ['우주선의 구조', '다른 임무의 사고'],
  question: ['우주 비행사는 왜 샌드위치를 숨겼을까?', '빵 한 조각이 왜 문제가 됐을까?'],
  ending: ['그 뒤에도 다섯 번 더 우주에 갔다', '지금은 무엇을 먹는지'],
  tone: ['가볍고 담백하게', '긴장감 있게'],
};
export const BriefSample = () => (
  <section className={css.sample} aria-label="예시: 세부 항목">
    <Head>“우주로 간 샌드위치”라면 이렇게 채워집니다. 내 영상에는 내 주제에 맞는 내용이 나오고, 하나씩 바꾸거나 잠글 수 있습니다.</Head>
    <dl className={css.brief}>{ITEMS.map((item) => { const many = item === 'parts' || item === 'leave_out'; return <Fragment key={item}><dt>{NAMES[item]}</dt><dd>{BRIEF[item].map((x, i) => <span key={x} className={many || !i ? css.on : undefined}>{item === 'parts' && <b>{i + 1}</b>}{x}</span>)}</dd></Fragment>; })}</dl>
  </section>
);

/** 예시 영상을 네 구간으로 나눈 것: 이름, 내용, 첫 장면과 끝 장면 */
const OUTLINE = [
  ['발사 두 시간 전', '존 영이 주머니에 샌드위치를 넣은 까닭', 0, 3], ['우주로 간 빵', '식당에서 산 빵이 로켓에 실려 떠난다', 4, 6],
  ['부스러지는 빵', '한 입 베어 물고 다시 넣기까지 30초', 7, 8], ['돌아온 뒤', '의회가 화를 내고 규칙이 생긴다', 9, 12],
] as const;
export const OutlineSample = () => (
  <section className={css.sample} aria-label="예시: 구성">
    <Head>“우주로 간 샌드위치”를 네 구간으로 나누면 이렇습니다. “구간 추가”로 직접 나누거나, 이야기 방향을 고르면 AI가 내 주제의 구성을 제안합니다.</Head>
    <ol className={css.outline}>{OUTLINE.map(([name, about, first, last]) => <li key={name}>
      <span>{clock(EXAMPLE[first]!.from)}</span><div><b>{name}</b><p>{about}</p></div>
      <div className={css.shots}>{EXAMPLE.slice(first, last + 1).map((s) => <img key={s.picture} src={s.picture} alt="" loading="lazy" />)}</div>
    </li>)}</ol>
  </section>
);

import {dateText} from '../numbers.ts';
import {SITE} from '../site.ts';
import {Icon} from '../ui.tsx';
import {Frame, Head} from './frame.tsx';
import css from './info.module.css';
import {RELEASES} from './releases.ts';

/** 바뀐 점 (docs/41 7-12). 맨 위에 지금 알고 있는 문제를 둔다 */
const KNOWN = [
  'AI가 고른 사진이 대사와 맞지 않을 수 있습니다. 확인이 필요한 장면을 표시하니 완성하기 전에 봐 주세요.',
  SITE ? '영상을 만드는 동안 그 PC의 창을 열어 두어야 합니다. 닫으면 멈추고, 다시 열면 이어서 만듭니다.' : '긴 영상은 만드는 데 오래 걸리고, 그동안 PC가 느려질 수 있습니다.',
  ...(SITE ? ['더빙은 한 번에 한 사람씩 합니다. 다른 사람이 먼저 시작했으면 차례를 기다립니다.'] : []),
  '대본, 자료, 편집 화면은 휴대전화에서 열 수 없습니다.',
];
export const Updates = () => (
  <Frame title="바뀐 점" at="/updates">
    <Head title="바뀐 점" />
    <section className={css.known} aria-labelledby="known"><h2 id="known"><Icon name="info" />지금 알고 있는 문제</h2><ul>{KNOWN.map((k) => <li key={k}>{k}</li>)}</ul></section>
    <ol className={css.releases}>{RELEASES.map(({version, on, title, notes}) => <li key={version}>
      <div><strong>{version}</strong><span>{on ? dateText(on) : '나올 예정'}</span></div>
      <div><h2>{title}</h2><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>
    </li>)}</ol>
  </Frame>
);

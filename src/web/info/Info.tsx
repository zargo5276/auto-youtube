import '../fonts/read.css';
import {Link} from 'wouter';
import {EXAMPLE} from '../example.ts';
import type {InfoPage} from '../links.ts';
import {cx, ui} from '../ui.tsx';
import {Contact} from './Contact.tsx';
import {Frame} from './frame.tsx';
import {Help} from './Help.tsx';
import css from './info.module.css';
import {Pricing} from './Pricing.tsx';
import {Privacy} from './Privacy.tsx';
import {Terms} from './Terms.tsx';
import {Updates} from './Updates.tsx';

/** 글 화면 모음. 첫 화면과 작업실에서는 받지 않는다 */
const PAGES = {'/pricing': Pricing, '/help': Help, '/terms': Terms, '/privacy': Privacy, '/contact': Contact, '/updates': Updates, missing: Lost};
export function Info({at}: {at: InfoPage | 'missing'}) { const Page = PAGES[at]; return <Page />; }

/** 없는 주소. 타임라인에서 한 장면이 빠진 모습이다 */
function Lost() {
  return (
    <Frame title="없는 페이지">
      <section className={css.lost} data-sheet="">
        <div aria-hidden="true">{EXAMPLE.slice(3, 8).map((s, i) => (i === 2 ? <span key={i} /> : <img key={i} src={s.picture} alt="" />))}</div>
        <h1>없는 페이지입니다</h1><p>주소가 바뀌었거나 삭제됐습니다.</p>
        <p><Link href="/" className={cx(ui.button, ui.primary, ui.large)}>첫 화면으로</Link><Link href="/help" className={cx(ui.button, ui.line, ui.large)}>도움말</Link></p>
      </section>
    </Frame>
  );
}

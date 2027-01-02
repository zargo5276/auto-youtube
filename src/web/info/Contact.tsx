import {useState} from 'react';
import {Link} from 'wouter';
import {useAbout} from '../about.ts';
import {Button, Icon, ui} from '../ui.tsx';
import {Frame, Head, Out} from './frame.tsx';
import css from './info.module.css';

/** 문의와 권리 침해 신고. 양식을 두지 않고 메일 주소로 받는다 (docs/41 7-6) */
export function Contact() {
  const {contact, waiting} = useAbout(), [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => { try { await navigator.clipboard.writeText(contact!); setCopied(true); } catch { setCopied(false); } };
  return (
    <Frame title="문의" at="/contact">
      <Head title="문의" say="개인이 운영해 답이 늦을 수 있습니다. 보통 7일 안에 답합니다." />
      <section className={css.mail} data-sheet="" aria-label="문의 이메일">
        {contact ? <><a href={`mailto:${contact}`}>{contact}</a><div><Button icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>주소 복사</Button><span className={ui.s} role="status">{copied ? '복사했습니다' : copied === false ? '복사하지 못했습니다. 주소를 직접 선택해 주세요' : ''}</span></div></>
          : waiting ? <p>불러오는 중</p> : <><b>문의 이메일을 준비하고 있습니다</b><p>정해지면 이 자리에 적습니다. 사용하다 막힌 것은 <Link href="/help">도움말</Link>에서 먼저 찾아봐 주세요.</p></>}
      </section>
      <div className={css.two}>
        <section><h2>사용하다 막혔을 때</h2><p>아래 세 가지를 적어 주시면 빨리 찾을 수 있습니다.</p>
          <ol className={css.steps}><li><b>무엇을 하고 있었는지</b><span>예: 자료 화면에서 사진을 바꾸고 있었습니다</span></li><li><b>화면에 나온 글</b><span>번호가 함께 나왔으면 그 번호도 적어 주세요</span></li><li><b>그때의 시각</b><span>예: 1월 2일 오후 3시쯤</span></li></ol>
          <p className={css.warn}><Icon name="warn" /><b>API 키와 비밀번호는 보내지 마세요.</b></p></section>
        <section><h2>내 사진이나 목소리가 허락 없이 쓰였을 때</h2><p>아래 내용을 보내 주시면 확인하고, 이 서비스에 저장된 것이면 지웁니다.</p>
          <ol className={css.steps}><li><b>영상의 주소와 나오는 시각</b></li><li><b>원래 자료의 주소</b></li><li><b>권리를 가진 분임을 알 수 있는 내용</b></li></ol>
          <p>유튜브에 올라간 영상은 <Out to="https://support.google.com/youtube/answer/2807622?hl=ko">유튜브에도 신고</Out>해야 내려갑니다.</p></section>
      </div>
    </Frame>
  );
}

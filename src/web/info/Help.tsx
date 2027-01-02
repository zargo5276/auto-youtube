import type {ReactNode} from 'react';
import {Link} from 'wouter';
import {EXAMPLE_ID} from '../../example/id.ts';
import {EXAMPLE} from '../example.ts';
import {ALLOWED} from '../numbers.ts';
import {SITE} from '../site.ts';
import {Doc, Frame, Head, Mail, Out, type Part} from './frame.tsx';
import css from './info.module.css';

/** 도움말과 자주 묻는 질문 (docs/41 7-5). 묶음 넷. 이 PC에서 혼자 켤 때는 회원과 서버에 관한 것을 뺀다 */
const Ask = ({q, children}: {q: string; children: ReactNode}) => <details className={css.ask}><summary>{q}</summary><div>{children}</div></details>;
/** 단계마다 예시 영상의 장면을 하나씩 붙인다 */
const STEPS = [['주제', '주제를 적거나 추천받고, AI가 조사한 이야기 방향에서 하나를 고릅니다.', 0], ['대본', '대사마다 붙은 근거를 원문과 비교해 확인합니다.', 6], ['자료', '찾아온 사진과 영상에서 표시된 장면만 보고 고릅니다.', 2], ['편집', '자막, 움직임, 색감, 음악을 보면서 정합니다.', 5], ['완성', '영상과 자막 파일, 자료 출처를 함께 받습니다.', 12]] as const;

export function Help() {
  const parts: Part[] = [
    {id: 'start', name: '시작하기', body: <>
      <ol className={css.steps}>
        <li><b>예시부터 열어 보세요</b><span><Link href={`/p/${EXAMPLE_ID}/script`}>예시 영상</Link>의 모든 단계를 볼 수 있습니다.{SITE && ' 로그인하지 않아도 됩니다.'} 내 영상으로 복사하면 자막과 장면을 바꿔 볼 수 있고, API 키도 필요 없습니다.</span></li>
        <li><b>글을 쓸 AI를 연결하세요</b><span>{SITE ? '무료로 시작하려면 키 두 개가 필요합니다. ' : 'Claude 구독을 쓰거나 API 키를 넣습니다. 무료로 쓰려면 키 두 개가 필요합니다. '}<Out to="https://aistudio.google.com/apikey">Gemini 키</Out>와 <Out to="https://app.tavily.com/home">Tavily 키</Out>를 만들어 <Link href="/settings#ai">설정의 글 AI</Link>에 넣어 주세요.</span></li>
        <li><b>30초 영상부터 만들어 보세요</b><span>주제를 한 줄 적으면 조사와 대본, 자료까지 먼저 채워집니다. 마음에 들지 않는 부분만 고칩니다.</span></li>
      </ol>
      <Ask q="어떤 기기가 필요한가요?"><p>대본, 자료, 편집 화면은 PC에서 열어 주세요. 휴대전화에서는 주제를 적고 완성 영상을 볼 수 있습니다.{SITE && ' 영상 파일은 접속한 PC의 브라우저가 만들어서 최신 Chrome이나 Edge가 필요합니다.'}</p></Ask>
      <Ask q="돈이 드나요?"><p>{SITE ? <>이 사이트에 내는 돈은 없습니다. 고른 AI에 따라 그 회사에 내는 돈이 있을 수 있습니다. <Link href="/pricing">이용 요금</Link>에서 금액을 볼 수 있습니다.</> : '프로그램은 무료입니다. 유료 AI를 고르면 그 회사에 내는 돈이 있습니다. 비용이 드는 작업은 시작할 때마다 예상 금액을 보여 드립니다.'}</p></Ask>
    </>},
    {id: 'make', name: '만들기', body: <>
      <ol className={css.path}>{STEPS.map(([name, about, i]) => <li key={name}><img src={EXAMPLE[i]!.picture} alt="" loading="lazy" /><b>{name}</b><span>{about}</span></li>)}</ol>
      <Ask q="AI가 영상을 통째로 만드나요?"><p>아니요. 실제 사진과 영상을 찾아 해설을 얹습니다. 고르면 AI 이미지나 영상 클립도 넣을 수 있고, 어느 장면인지 표시합니다.</p></Ask>
      <Ask q="사실이 틀리면 누가 책임지나요?"><p>AI는 틀릴 수 있습니다. 근거를 보여 드리지만 올리기 전에 직접 확인해야 하고, 올린 영상의 책임은 만든 분에게 있습니다.</p></Ask>
      <Ask q="영상을 만드는 데 얼마나 걸리나요?"><p>영상의 길이와 PC에 따라 다릅니다. 만드는 동안 진행한 만큼을 화면에 표시합니다.{SITE ? ' 창을 닫거나 PC가 잠들면 멈추고, 다시 열면 만든 부분부터 이어서 할 수 있습니다.' : ' 창을 닫아도 작업실이 켜져 있으면 계속합니다.'}</p></Ask>
      <Ask q="한도에 걸려 멈췄습니다"><p>고른 AI의 하루 양을 모두 쓴 것입니다. 다른 AI로 저절로 바꾸지 않습니다. 기다렸다가 이어서 하거나 설정에서 다른 AI를 골라 주세요. 만든 것은 그대로 있습니다.</p></Ask>
      <Ask q="맞는 사진을 찾지 못했습니다"><p>비슷한 그림으로 몰래 채우지 않고 비워 둡니다. 그 장면을 열어 검색어를 바꾸거나, 내 사진을 넣거나, AI로 만들 수 있습니다.</p></Ask>
    </>},
    {id: 'upload', name: '올리기', body: <>
      <Ask q="찾은 사진을 수익 영상에 써도 되나요?"><p>자료마다 조건이 다릅니다. 조건을 표시하고 확인이 필요한 것은 따로 묻습니다. 상표나 사람이 보이면 더 살펴보세요. 이 서비스가 저작권을 대신 보증하지는 않습니다.</p></Ask>
      <Ask q="유튜브 수익 심사를 통과하나요?"><p>약속할 수 없습니다. 유튜브는 서로 비슷한 영상을 찍어 낸 채널의 수익을 막습니다. 주제, 관점, 이야기를 영상마다 새로 정해 주세요.</p></Ask>
      <Ask q="AI를 썼다고 알려야 하나요?"><p>실제처럼 보이는 AI 장면이나 AI 음악이 있으면 올릴 때 ‘AI 사용’을 ‘예’로 고르세요. 완성 화면이 해당하는 장면을 알려 드립니다. 기본 AI 음성을 쓴 영상은 설명에 AI 음성임을 적어 주세요. 완성 화면에서 복사하는 설명에 들어 있습니다.</p></Ask>
      <Ask q="설명에 무엇을 붙이나요?"><p>완성 화면의 “제목과 설명 복사”를 누르면 제목, 설명, 챕터, 자료 출처가 한 번에 복사됩니다. 유튜브의 설명 칸에 그대로 붙이면 됩니다.</p></Ask>
      <Ask q="만든 영상은 누구 것인가요?"><p>이 서비스는 영상의 권리를 갖지 않습니다. 영상에 들어간 사진, 음악, 음성에는 각각의 조건이 남습니다.</p></Ask>
    </>},
    {id: 'account', name: SITE ? '계정과 자료' : '자료와 키', body: <>
      <Ask q="내 대본으로 AI를 학습시키나요?"><p>이 서비스는 학습에 쓰지 않습니다. 고른 AI 회사의 조건은 따로 있습니다. 무료 Gemini에 보낸 내용은 구글이 제품 개선에 씁니다.</p></Ask>
      <Ask q="API 키는 안전한가요?"><p>{SITE ? '서버에 암호화해 저장하고 그 회사에만 보냅니다.' : '이 PC에만 저장하고 그 회사에만 보냅니다.'} 화면에는 끝 4자만 보입니다. 걱정되면 회사 사이트에서 사용 한도를 낮게 정한 키를 만들어 주세요.</p></Ask>
      {SITE ? <>
        <Ask q="얼마나 보관하나요?"><p>완성 영상은 {ALLOWED.film_days}일, 휴지통의 영상은 {ALLOWED.trash_days}일 뒤에 지웁니다. 대본과 자료는 직접 지울 때까지 남습니다. 한 사람이 영상 {ALLOWED.videos}편, {ALLOWED.megabytes}MB까지 쓸 수 있습니다.</p></Ask>
        <Ask q="계정을 삭제하려면 어떻게 하나요?"><p>설정의 “계정 삭제”를 누르면 영상과 목소리, API 키, 로그인 기록을 모두 지웁니다. 되돌릴 수 없으니 필요한 영상을 먼저 다운로드해 주세요.</p></Ask>
        <Ask q="서비스가 끝나면 어떻게 되나요?"><p>30일 전에 사이트에 알리고, 그동안 모두 다운로드할 수 있게 합니다.</p></Ask>
        <Ask q="여기에 없는 것은 어디에 묻나요?"><p><Link href="/contact">문의</Link> 화면에서 보내 주세요. 주소는 <Mail />입니다.</p></Ask>
      </> : <Ask q="만든 것은 어디에 있나요?"><p>모두 이 PC의 프로그램 폴더 안에 있습니다. 완성한 영상은 “완성본” 폴더에 자막, 출처와 함께 모아 둡니다.</p></Ask>}
    </>},
  ];
  return <Frame title="도움말" at="/help"><Head title="도움말" say="처음이면 시작하기부터 보세요. 막힌 곳이 있으면 아래에서 묶음을 고르고 질문을 눌러 보세요." /><Doc parts={parts} /></Frame>;
}

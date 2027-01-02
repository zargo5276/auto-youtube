import {useState} from 'react';
import {Link} from 'wouter';
import {costOf, EPISODE, MODELS, usdText, usdToMake, usdToSpeak, type Choice, type Maker} from '../../models.ts';
import {ALLOWED, dateText, PRICE_PAGES, PRICED} from '../numbers.ts';
import {cx, Icon, ui} from '../ui.tsx';
import {Frame, Head, Out, Table} from './frame.tsx';
import css from './info.module.css';

/** 이용 요금 (docs/41 7-4). 금액은 프로그램이 실제로 쓰는 계산(models.ts)에서 나오고, 값은 회사의 공식 페이지에서 확인한 것만 적는다 */
const won = (usd: number) => { const n = usd * PRICED.rate; return n === 0 ? '0원' : `약 ${(n < 100 ? Math.max(1, Math.round(n)) : Math.round(n / 10) * 10).toLocaleString('ko')}원`; };
type Plan = {id: string; name: string; of: string; usd: number; free?: true};
const COMPANY: Partial<Record<Maker, string>> = {gemini: 'Google', gemini_paid: 'Google, 유료 키', openai: 'OpenAI', anthropic: 'Anthropic'};
const PLANS: Plan[] = [
  {id: 'free', name: 'Gemini 무료', of: '하루에 쓸 수 있는 양이 정해져 있습니다', usd: 0, free: true},
  ...(['openai', 'gemini_paid', 'anthropic'] as const).flatMap((maker) => MODELS[maker].map((m) => { const one: Choice = {maker, model: m.id}; return {id: m.id, name: m.name, of: COMPANY[maker]!, usd: costOf({main: one, light: one, custom: null}, EPISODE).reduce((n, c) => n + (c.usd ?? 0), 0)}; })).toSorted((a, b) => a.usd - b.usd),
];
const MOST = 20, CLIP = 5;
function Count({name, about, value, onChange}: {name: string; about: string; value: number; onChange: (n: number) => void}) {
  return <div className={css.count}><span><b>{name}</b><small>{about}</small></span><button type="button" aria-label={`${name} 빼기`} disabled={!value} onClick={() => onChange(value - 1)}>−</button><output aria-label={`${name} 수`}>{value}</output><button type="button" aria-label={`${name} 더하기`} disabled={value >= MOST} onClick={() => onChange(value + 1)}>+</button></div>;
}

export function Pricing() {
  const [at, setAt] = useState('free'), [images, setImages] = useState(0), [clips, setClips] = useState(0), plan = PLANS.find((p) => p.id === at)!, image = usdToMake('image') * images, clip = usdToMake('clip', CLIP) * clips, total = plan.usd + image + clip;
  const letters = 360, qwen = usdToSpeak({maker: 'qwen', model: ''}, letters), eleven = usdToSpeak({maker: 'elevenlabs', model: ''}, letters);
  return (
    <Frame title="이용 요금" at="/pricing">
      <Head title="이 사이트에 내는 돈은 없습니다" say="포트폴리오 시연 서비스라 결제 기능이 없습니다. 아래 비용은 직접 고른 회사에 내는 돈입니다." />
      <section className={css.bill} aria-labelledby="bill">
        <div>
          <h2 id="bill">1분 영상 한 편을 만들면</h2><p className={ui.m}>글을 쓸 AI를 골라 보세요. 금액은 어림값입니다.</p>
          <div className={css.plans} role="radiogroup" aria-label="글을 쓸 AI">{PLANS.map((p) => <label key={p.id} className={cx(p.id === at && css.on)}><input type="radio" name="plan" checked={p.id === at} onChange={() => setAt(p.id)} /><span><b>{p.name}</b><small>{p.of}</small></span><span>{won(p.usd)}</span></label>)}</div>
          <h3>AI 이미지와 영상 클립을 넣으면</h3><p className={ui.m}>넣지 않아도 됩니다. 실제 사진과 영상을 찾는 것은 무료입니다.</p>
          <Count name="AI 이미지" about={`한 장 ${won(usdToMake('image'))}`} value={images} onChange={setImages} /><Count name="AI 영상 클립" about={`${CLIP}초 하나 ${won(usdToMake('clip', CLIP))}`} value={clips} onChange={setClips} />
        </div>
        <div className={css.receipt} data-sheet="">
          <h3>예상 금액</h3>
          <dl><div><dt>글 AI, {plan.name}</dt><dd>{won(plan.usd)}</dd></div>{images > 0 && <div><dt>AI 이미지 {images}장</dt><dd>{won(image)}</dd></div>}{clips > 0 && <div><dt>AI 영상 클립 {clips}개</dt><dd>{won(clip)}</dd></div>}<div><dt>웹 검색, Tavily 무료</dt><dd>0원</dd></div><div><dt>기본 AI 음성</dt><dd>0원</dd></div><div><dt>영상 만들기와 저장</dt><dd>0원</dd></div><div><dt>이 사이트</dt><dd>0원</dd></div></dl>
          <p className={css.total} aria-live="polite"><span>모두</span><strong>{won(total)}</strong>{total > 0 && <small>{usdText(total)}</small>}</p>
          <p>{plan.free ? '하루 양이 차면 멈추고 알려 드립니다. 다음 날 이어서 만들 수 있습니다.' : '비용이 드는 작업은 시작할 때마다 예상 금액을 보여 드리고, 확인해야 시작합니다.'}</p>
        </div>
      </section>
      <section className={css.wide}><h2>그 밖의 비용</h2>
        <Table head={['하는 일', '예상 비용', '확인한 곳']} rows={[
          ['웹 검색', 'Tavily가 매달 1,000크레딧을 무료로 줍니다. 카드가 필요 없습니다.', <Out to={PRICE_PAGES.tavily}>Tavily 가격</Out>],
          ['내 목소리, Qwen', `1분 영상의 대사를 읽는 데 ${won(qwen)}. 목소리를 새로 만들 때 0.01달러`, <Out to={PRICE_PAGES.qwen}>Alibaba Cloud 가격</Out>],
          ['내 목소리, ElevenLabs', `1분 영상의 대사를 읽는 데 ${won(eleven)}. 목소리를 복제하려면 월 6달러인 Starter 요금제부터 필요합니다. 세금은 따로입니다.`, <><Out to={PRICE_PAGES.elevenlabs}>ElevenLabs 요금제</Out><br /><Out to={PRICE_PAGES.elevenlabs_api}>API 가격</Out></>],
        ]} /></section>
      <section className={css.wide}><h2>회원 한 사람이 쓸 수 있는 만큼</h2>
        <dl className={css.limits}><div><dt>영상</dt><dd>{ALLOWED.videos}<small>편</small></dd></div><div><dt>저장 용량</dt><dd>{ALLOWED.megabytes}<small>MB</small></dd></div><div><dt>파일 하나</dt><dd>{ALLOWED.file}<small>MB</small></dd></div><div><dt>더빙과 영상 만들기 등</dt><dd>{ALLOWED.turns}<small>번, 하루</small></dd></div><div><dt>완성 영상을 두는 기간</dt><dd>{ALLOWED.film_days}<small>일</small></dd></div></dl>
        <p>완성 영상은 {ALLOWED.film_days}일 뒤 서버에서 지우니 그 전에 다운로드해 주세요.</p></section>
      <section className={cx(css.wide, css.basis)}><h2>금액을 계산한 방법</h2>
        <p>{dateText(PRICED.on)}에 각 회사의 공식 가격을 확인하고, 그날의 <Out to={PRICED.rate_from}>환율</Out>인 1달러 {PRICED.rate.toLocaleString('ko')}원으로 바꿨습니다. 1분 영상은 글 AI를 {EPISODE.reduce((n, x) => n + (x.times ?? 1), 0)}번쯤 부르는 것으로 셌고, 문장을 다시 쓰면 더 듭니다. 회사가 요금을 바꿀 수 있습니다.</p>
        <p><Icon name="link" />글 AI 가격: <Out to={PRICE_PAGES.openai}>OpenAI</Out>, <Out to={PRICE_PAGES.gemini}>Google Gemini</Out>, <Out to={PRICE_PAGES.anthropic}>Anthropic Claude</Out></p>
        <p>무료로 시작하는 방법은 <Link href="/help#start">도움말의 시작하기</Link>에 있습니다.</p></section>
    </Frame>
  );
}

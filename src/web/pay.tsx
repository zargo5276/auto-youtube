import {useEffect, useRef, useSyncExternalStore} from 'react';
import {usdText} from '../models.ts';
import type {Quote} from '../server/quote.ts';
import css from './pay.module.css';
import {Button, comma, Dialog, ui} from './ui.tsx';

/** 돈이 나가는 요청을 보내기 전에 금액을 보여 주는 창. api.ts가 서버의 "확인 필요" 답을 받으면 여기에 묻는다 */
type Waiting = {quote: Quote; answer: (yes: boolean) => void};
let line: Waiting[] = [];
const watchers = new Set<() => void>(), set = (next: Waiting[]) => { line = next; for (const watcher of watchers) watcher(); };
export const askPay = (quote: Quote) => new Promise<boolean>((done) => set([...line, {quote, answer: done}]));

export function PayDialog() {
  const now = useSyncExternalStore((watcher) => { watchers.add(watcher); return () => void watchers.delete(watcher); }, () => line[0]), read = useRef<HTMLDivElement>(null);
  // 처음 초점은 버튼이 아니라 금액에 둔다. 버튼을 누르던 Enter가 이어져도 금액을 보기 전에 시작되거나 닫히지 않는다
  useEffect(() => read.current?.focus(), [now]);
  if (!now) return null;
  const {id, items, usd} = now.quote, answer = (yes: boolean) => { if (line[0] !== now) return; set(line.slice(1)); now.answer(yes); };
  return (
    <Dialog key={id} title="사용할 금액을 확인해 주세요" width={520} onClose={() => answer(false)}
      foot={<><Button onClick={() => answer(false)}>취소</Button><span className={ui.gap} /><Button look="primary" onClick={() => answer(true)}>{usd === null ? '금액을 모르지만 시작' : usd > 0 && usd < 0.01 ? `${usdText(usd)}으로 시작` : `약 ${usdText(usd)}로 시작`}</Button></>}>
      <div ref={read} tabIndex={-1} className={css.read}><table className={css.table}>
        <thead><tr><th>AI</th><th>양</th><th>예상 금액</th></tr></thead>
        <tbody>{items.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.amount ?? `약 ${comma(x.calls)}회`}</td><td>{x.usd === null ? '알 수 없음' : usdText(x.usd)}</td></tr>)}</tbody>
      </table></div>
      <p className={css.note}>{usd === null ? '이 모델의 가격이 없어 금액을 계산하지 못했습니다. 그 회사의 가격표를 먼저 확인해 주세요.' : items.every((x) => x.amount?.startsWith('음성')) ? '글자 수와 공식 가격으로 넉넉하게 계산했습니다. 요금제에 포함된 사용량에서 먼저 줄어들 수 있습니다. 중간에 끊겨도 요금이 나가는 일이 있습니다.' : items.every((x) => x.amount) ? '이미지와 영상의 공식 가격으로 계산했습니다. 만들지 못해도 요금이 나가는 일이 있습니다.' : '전에 측정한 평균으로 계산했습니다. 웹 글을 읽는 조사와 사실 확인은 가장 많이 읽을 때로 계산합니다. 글이 길거나 다시 쓰는 일이 생기면 더 나올 수 있습니다.'} 사용한 양은 설정의 사용량에 남습니다.</p>
    </Dialog>
  );
}

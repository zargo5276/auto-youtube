import type {Plan} from '../api.ts';
import {SITE} from '../site.ts';
import {dayText, Notice, timeText, ui} from '../ui.tsx';
import css from './PlanMeters.module.css';

const NAMES: Record<string, string> = {session: '현재 5시간', weekly_all: '이번 주'};
const resetText = (at: string) => `${dayText(at) === '오늘' ? '' : `${dayText(at)} `}${timeText(at)} 초기화`;

/** Claude 구독의 사용 비율. 읽지 못하면 0%로 적지 않는다. 지금 고른 AI가 구독을 쓰지 않으면 설치나 로그인을 시키지 않는다 */
export function PlanMeters({plan, needed}: {plan: NonNullable<Plan>; needed: boolean}) {
  if (!needed && !plan.limits) return <p className={ui.s}>지금 고른 AI는 Claude 구독을 쓰지 않아 연결하지 않아도 됩니다.</p>;
  if (SITE && plan.login !== 'ok') return <Notice tone="ask" icon="warn" title="서버에서는 Claude 구독을 쓸 수 없습니다">구독은 로그인한 PC에서만 됩니다. 위의 글 AI에서 Gemini 같은 다른 AI를 골라 주세요. 그 전에는 조사와 대본을 시작할 수 없습니다.</Notice>;
  if (plan.login === 'missing') return <Notice tone="ask" icon="warn" title="이 PC에 Claude Code가 없습니다">조사와 대본에 필요합니다. Claude Code를 설치하고 로그인한 뒤 새로고침을 눌러 주세요.</Notice>;
  if (plan.login === 'signed_out') return <Notice tone="ask" icon="warn" title="Claude에 로그인되어 있지 않습니다">명령 창에서 claude를 실행해 로그인한 뒤 새로고침을 눌러 주세요.</Notice>;
  if (plan.login === 'not_plan') return <Notice tone="bad" icon="warn" title="Claude가 구독이 아닌 방식으로 연결되어 있습니다">요금이 따로 나갈 수 있어 AI 작업을 막았습니다. 명령 창에서 claude를 실행해 구독 계정으로 로그인해 주세요.</Notice>;
  if (!plan.limits) return <Notice tone="ask" icon="warn" title="구독 사용량을 확인할 수 없습니다">Claude가 사용량을 알려 주지 않았습니다. Claude의 설정에 있는 “사용량”에서 볼 수 있습니다. 작업은 계속할 수 있습니다.</Notice>;
  return plan.limits.map(({kind, model, percent, resets_at}) => {
    const name = NAMES[kind] ?? (model ? `이번 주 ${model}` : '그 밖의 제한'), shown = Math.round(percent);
    return (
      <div key={`${kind}${model}`} className={css.meter}>
        <b>{name}</b>
        <span className={css.track}><i style={{width: `${Math.min(100, percent)}%`}} /></span>
        <b>{shown}% 사용</b>
        <span className={css.reset}>{resets_at && resetText(resets_at)}</span>
      </div>
    );
  });
}

import {cautionOf, FIELD_NAMES} from '../../caution.ts';
import {useCurrent} from '../project.tsx';
import {Notice} from '../ui.tsx';

/** 건강, 돈, 법, 정치를 조언하는 주제에 한 번 보이는 주의. 막지 않는다 */
export function Caution({className}: {className?: string}) {
  const {project: p} = useCurrent(), field = cautionOf(p.topic, p.detail, p.pasted ? p.title : null);
  if (!field) return null;
  return (
    <div className={className}><Notice icon="info" title={`${FIELD_NAMES[field]}${field === 'politics' ? '를' : '을'} 조언하는 주제로 보입니다`}>해설이 전문가인 것처럼 말하거나 무엇을 하라고 권하지 않게 해 주세요. 확인한 사실을 출처와 함께 전하는 쪽이 좋습니다. 유튜브는 전문가인 척하는 AI 인물이 건강, 돈, 법, 정치를 조언하는 채널의 수익을 제한한다고 안내합니다. <a href="https://support.google.com/youtube/answer/1311392?hl=ko" target="_blank" rel="noreferrer">유튜브 안내</a></Notice></div>
  );
}

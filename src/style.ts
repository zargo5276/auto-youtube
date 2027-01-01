import type {Project} from './schema.ts';

/** 장면의 평균 길이(초). 템플릿이 정하고, 1.0에서 만든 영상은 그때의 영상 스타일로 계산한다 */
const STYLE = {story: 3.2, hist: 4.5, case: 4, know: 3, brand: 3} as const, PACE = {slow: 1.25, mid: 1, fast: 0.8} as const;
export const averageSeconds = ({style, pace_seconds}: Pick<Project, 'style' | 'pace_seconds'>) => (pace_seconds ?? STYLE[style.name]) * PACE[style.pace];
/** 음성을 만들기 전에 길이를 어림하는 값. 띄어쓰기를 뺀 글자 수 */
export const CHARS_PER_SECOND = 6.1;

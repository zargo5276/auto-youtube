/** 영상 스타일의 값. 화면과 서버가 함께 쓴다. shares는 실제 자료, 문서와 지도와 숫자, 참고 화면의 비중이다 */
export const STYLES = {
  story: {name: '이야기 해설', average: 3.2, about: '궁금증을 만들며 빠르게 이어 갑니다', motion: '확대 위주', transition: '컷', shares: [35, 15, 25]},
  hist: {name: '역사 다큐', average: 4.5, about: '실제 사진과 기록을 천천히 보여 줍니다', motion: '느린 확대', transition: '시대가 바뀔 때 디졸브', shares: [60, 20, 15]},
  case: {name: '사건 기록', average: 4, about: '문서와 증거를 차분하게 따라갑니다', motion: '정지 위주', transition: '구간이 바뀔 때 페이드', shares: [55, 30, 10]},
  know: {name: '지식 설명', average: 3, about: '지도와 숫자로 쉽게 설명합니다', motion: '도표만 움직임', transition: '컷', shares: [25, 35, 25]},
  brand: {name: '제품 이야기', average: 3, about: '물건을 밝고 깔끔하게 보여 줍니다', motion: '확대와 이동', transition: '컷', shares: [50, 20, 20]},
} as const;
const PACE = {slow: 1.25, mid: 1, fast: 0.8} as const;

/** 장면의 평균 길이(초) */
export const averageSeconds = ({name, pace}: {name: keyof typeof STYLES; pace: keyof typeof PACE}) => STYLES[name].average * PACE[pace];
/** 음성을 만들기 전에 길이를 어림하는 값. 띄어쓰기를 뺀 글자 수 */
export const CHARS_PER_SECOND = 6.1;

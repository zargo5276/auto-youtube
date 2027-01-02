/** 글로 알리는 한도. 서버가 실제로 막는 값(limits.ts)과 같은지는 tests/info.test.ts가 견준다 */
export const ALLOWED = {videos: 3, megabytes: 100, file: 50, turns: 10, film_days: 30, trash_days: 30, /** 가입 확인을 하지 않은 계정을 두는 날 */ unsure_days: 7, /** 로그인을 유지하는 시간과 날 */ stay_hours: 12, keep_days: 30} as const;
/** 바깥 가격을 공식 페이지에서 직접 확인한 날과 그날의 환율. 가격 자체는 models.ts에 있다 */
export const PRICED = {on: '2027-01-02', rate: 1330, /** 환율을 본 곳 */ rate_from: 'https://open.er-api.com/v6/latest/USD'} as const;
/** 회사마다 가격을 확인한 공식 페이지 */
export const PRICE_PAGES = {
  openai: 'https://developers.openai.com/api/docs/pricing', anthropic: 'https://platform.claude.com/docs/en/about-claude/pricing', gemini: 'https://aistudio.google.com/docs/pricing',
  tavily: 'https://www.tavily.com/pricing', qwen: 'https://www.alibabacloud.com/help/en/model-studio/model-pricing', elevenlabs: 'https://elevenlabs.io/pricing', elevenlabs_api: 'https://elevenlabs.io/pricing/api',
} as const;
export const dateText = (day: string) => { const [y, m, d] = day.split('-').map(Number); return `${y}년 ${m}월 ${d}일`; };

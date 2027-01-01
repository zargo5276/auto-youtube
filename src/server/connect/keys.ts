import type {KeyName} from '../../models.ts';
import {envValue, saveEnv} from '../files.ts';

/**
 * AI 회사의 API 키. .env에만 두고, 그 회사에 보내는 요청에만 쓴다. 화면에는 끝 네 글자만 보내고, 기록과 오류에는 넣지 않는다.
 * ANTHROPIC_API_KEY처럼 널리 쓰는 이름은 피한다. 다른 프로그램이 .env에서 읽어 구독 대신 API로 청구할 수 있다.
 */
const ENV: Record<KeyName, string> = {gemini: 'GEMINI_FREE_KEY', tavily: 'TAVILY_KEY', gemini_paid: 'GEMINI_PAID_KEY', openai: 'OPENAI_KEY', anthropic: 'CLAUDE_API_KEY', custom: 'CUSTOM_AI_KEY', qwen: 'QWEN_VOICE_KEY', elevenlabs: 'ELEVENLABS_KEY'};
/** .env의 한 줄에 그대로 들어가는 글자만 받는다. 빈칸, 줄바꿈, 따옴표, #은 다른 줄을 망가뜨린다 */
export const KEY = /^[A-Za-z0-9._\-:=+/~]{8,400}$/;

export const keyOf = (name: KeyName) => envValue(ENV[name]);
export const saveKey = (name: KeyName, key: string | null) => saveEnv(ENV[name], key);
/** 화면에 보일 끝 네 글자. 짧은 키는 네 글자도 많은 부분이라 가린다 */
export const tailOf = (name: KeyName): {tail: string} | null => { const key = keyOf(name); return key === null ? null : {tail: key.length >= 16 ? key.slice(-4) : ''}; };

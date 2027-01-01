import type {Tokens} from '../../models.ts';
import type {Content} from './claude.ts';

/** 회사마다 다른 것을 감추는 양식. 회사별 파일은 모두 Call을 받아 Reply를 주고, 안 되면 Trouble을 던진다 (docs/30 6-5) */

/** 공개 유튜브 영상의 주소와 볼 구간(초). Gemini만 받는다 */
export type Video = {uri: string; start: number; end: number};
export type Call = {/** 지침 글 */ guide: string; content: Content; /** 회사가 받는 모양으로 바꾼 답의 양식 */ schema: Record<string, unknown>; model: string; key: string | null; signal: AbortSignal; video?: Video};
export type Reply = {/** JSON으로 읽지 못했으면 undefined */ answer: unknown; tokens: Tokens | null};

/**
 * refused 거절, cut 잘린 답, minute 분당 한도, day 하루 한도, month 요금제의 한도, money 잔액 없음, key 키 틀림, denied 키는 맞지만 쓸 수 없음,
 * model 없는 모델, request 받지 않는 요청, busy 그 회사의 고장, offline 연결 끊김, late 시간 넘김
 */
export type Kind = 'refused' | 'cut' | 'minute' | 'day' | 'month' | 'money' | 'key' | 'denied' | 'model' | 'request' | 'busy' | 'offline' | 'late';
/** 회사가 준 글에는 키나 보낸 글이 섞일 수 있어 담지 않는다 */
export class Trouble extends Error {
  kind: Kind;
  /** 다시 해도 되는 때까지 남은 초 */
  wait: number | null;
  /** 거절하거나 잘려도 토큰 값은 나간다 */
  tokens: Tokens | null;
  constructor(kind: Kind, {wait = null, tokens = null}: {wait?: number | null; tokens?: Tokens | null} = {}) {
    super(kind);
    this.kind = kind;
    this.wait = wait;
    this.tokens = tokens;
  }
}

/** 이 회사들의 주소는 정해져 있다. 검사에서만 바꿔 끼운다 */
export const hosts = {openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com', gemini: 'https://generativelanguage.googleapis.com', tavily: 'https://api.tavily.com', /** 영상의 제목만 묻는다 */ youtube: 'https://www.youtube.com', qwen: 'https://dashscope-intl.aliyuncs.com', elevenlabs: 'https://api.elevenlabs.io'};

type Failed = {status?: number; code?: string; text?: string; headers?: Headers};
const seconds = (headers?: Headers) => {
  const after = Number(headers?.get('retry-after') || NaN), reset = Number(headers?.get('x-ratelimit-reset') || NaN);
  if (Number.isFinite(after)) return Math.max(1, after);
  // OpenRouter는 다시 되는 때를 1970년부터의 밀리초로 준다
  return reset > 1e12 ? Math.max(1, (reset - Date.now()) / 1000) : null;
};
/** 상태 번호와 코드로 까닭을 가른다. text는 가르는 데만 쓰고 버린다 */
export function troubleOf({status, code = '', text = '', headers}: Failed): Trouble {
  const wait = seconds(headers), all = `${code} ${text}`;
  if (status === 402 || /insufficient_quota|payment_required|credit balance/i.test(all)) return new Trouble('money');
  if (status === 401 || code === 'authentication' || /api.?key not valid|API_KEY_INVALID|invalid_api_key/i.test(all)) return new Trouble('key');
  if (status === 429 || /rate_limit|quota_exceeded|too_many_requests/i.test(code)) return new Trouble(/quota_exceeded|per.?day|\b[RT]PD\b|daily/i.test(all) || (wait ?? 0) > 3600 ? 'day' : 'minute', {wait});
  if (status === 403) return new Trouble('denied');
  if (status === 404) return new Trouble('model');
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409) return new Trouble('request');
  return new Trouble(status === undefined && !code ? 'offline' : 'busy');
}

/** 공식 SDK 셋의 오류는 칸 이름이 비슷하다. status, 받은 내용(error), headers만 본다 */
export function fromSdk(e: unknown): Trouble {
  if (e instanceof Trouble) return e;
  // 부품이 연결 오류로 한 번 감싼 것
  if ((e as {cause?: unknown}).cause instanceof Trouble) return (e as {cause: Trouble}).cause;
  const {status, error, code, message, headers} = e as {status?: number; error?: {code?: unknown; type?: unknown; error?: {code?: unknown; type?: unknown; status?: unknown}}; code?: unknown; message?: string; headers?: Headers}, body = error?.error ?? error;
  const name = [body?.code, (body as {status?: unknown} | undefined)?.status, body?.type, code].find((x): x is string => typeof x === 'string') ?? '';
  // 연결이 끊긴 오류의 코드(ECONNRESET 등)는 회사가 준 것이 아니다
  return troubleOf({status, code: /^E[A-Z]+$|^UND_/.test(name) ? '' : name, text: message, headers: typeof headers?.get === 'function' ? headers : undefined});
}

/** 답을 ```로 감싸는 모델이 있다 */
export function parsed(text: string | null | undefined): unknown {
  const body = (text ?? '').trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
  try { return JSON.parse(body); } catch { return undefined; }
}

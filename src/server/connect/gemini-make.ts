import type {Interactions} from '@google/genai';
import type {Kind} from '../../order.ts';
import {MAKE, MAKE_LIMITS, type MadeTokens} from '../../models.ts';
import type {Side} from '../../look.ts';
import {pause} from './found.ts';
import {fromSdk, hosts, Trouble, troubleOf} from './reply.ts';

/**
 * 유료 Gemini로 이미지와 영상 클립을 만든다. 요청 모양은 2026-12-31에 공식 문서와 설치된 부품(3.12.0)의 타입에서 확인했다.
 * https://aistudio.google.com/docs/image-generation https://aistudio.google.com/docs/omni https://aistudio.google.com/docs/background-execution
 * 영상 모델이 background를 받는지는 문서에 없다. 받지 않으면 흘려받기로 바꿔, 어느 쪽이든 작업 번호를 먼저 받아 둔다.
 */

export type Made = {bytes: Buffer; tokens: MadeTokens | null};
type Asked = {prompt: string; side: Side; key: string; signal: AbortSignal};
/** 영상을 기다리고 받는 한계. 끝까지 못 받으면 번호를 남겨 나중에 다시 받는다. 검사에서만 바꾼다 */
export const waits = {every: MAKE_LIMITS.every, most: MAKE_LIMITS.clip, misses: MAKE_LIMITS.misses, biggest: MAKE_LIMITS.file * 1024 * 1024} as Record<'every' | 'most' | 'misses' | 'biggest', number>;
const REFUSED = /safety|blocklist|prohibited|recitation|spii|blocked/i;

const clientOf = async (key: string) => { const {GoogleGenAI} = await import('@google/genai'); return new GoogleGenAI({apiKey: key, vertexai: false, httpOptions: {baseUrl: hosts.gemini}}); };
const ratioOf = (side: Side) => (side === 'landscape' ? '16:9' as const : '9:16' as const);
const once = (signal: AbortSignal) => ({retries: {strategy: 'none' as const}, signal});
/** 오류의 코드가 안전 규칙이면 거절이다 */
function trouble(e: unknown): Trouble {
  if (e instanceof Trouble) return e;
  const {error} = e as {error?: {error?: {code?: unknown}}}, code = error?.error?.code;
  return typeof code === 'string' && REFUSED.test(code) ? new Trouble('refused') : fromSdk(e);
}
type Usage = {total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number; output_tokens_by_modality?: {modality?: string; tokens?: number}[]};
/** 그림과 영상의 토큰은 글보다 비싸 따로 센다. 나눠 적혀 있지 않으면 모두 만든 것으로 본다 */
function tokensOf(u: Usage | undefined): MadeTokens | null {
  if (!u) return null;
  const all = u.total_output_tokens ?? 0, text = (u.output_tokens_by_modality ?? []).filter((m) => m.modality === 'text').reduce((n, m) => n + (m.tokens ?? 0), 0);
  return {input: u.total_input_tokens ?? 0, text: text + (u.total_thought_tokens ?? 0), made: Math.max(0, all - text)};
}
type Finished = Pick<Interactions.Interaction, 'status' | 'errors'> & {usage?: Usage};
/** 끝났지만 만들지 못한 것. 한도에 걸린 것은 만들기 전에 멈춘 것이다 */
function failureOf({errors = []}: Finished): Trouble {
  const all = errors.map((e) => JSON.stringify(e)).join(' ');
  return /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(all) ? troubleOf({status: 429, code: 'rate_limit_exceeded', text: all}) : REFUSED.test(all) ? new Trouble('refused') : new Trouble('busy');
}

/** 만드는 일이 끝나 버린 것. 그 번호로 다시 물어도 같다 */
export class Ended extends Trouble {}
/** 다 만들었지만 파일을 받지 않은 것. 요금은 나갔다. place는 모르는 주소, big은 너무 큰 파일이다 */
export class Unreceived extends Trouble {
  why: 'place' | 'big';
  made: MadeTokens | null;
  constructor(why: 'place' | 'big', made: MadeTokens | null) { super('request'); this.why = why; this.made = made; }
}

export async function makeImage({prompt, side, key, signal}: Asked): Promise<Made> {
  const client = await clientOf(key), late = AbortSignal.timeout(MAKE_LIMITS.image * 1000);
  try {
    // store를 끄면 구글이 주문 글과 그림을 보관하지 않는다
    const got = await client.interactions.create({
      model: MAKE.image.model, store: false, input: [{type: 'text', text: prompt}], response_format: {type: 'image', aspect_ratio: ratioOf(side), image_size: '2K', mime_type: 'image/jpeg'},
    }, once(AbortSignal.any([signal, late])));
    const data = got.output_image?.data;
    // 그림 없이 글만 답하는 것은 만들지 않겠다는 뜻이다
    if (!data) throw got.status === 'completed' ? new Trouble('refused') : failureOf(got as Finished);
    return {bytes: Buffer.from(data, 'base64'), tokens: tokensOf(got.usage as Usage | undefined)};
  } catch (e) {
    throw late.aborted && !signal.aborted ? new Trouble('late') : trouble(e);
  }
}

/** 영상 클립을 시킨다. 번호를 받는 순간 onId를 부른다. 번호를 받은 뒤에는 연결이 끊겨도 잃지 않는다 */
export async function askClip({prompt, side, seconds, key, signal}: Asked & {seconds: number}, onId: (id: string) => void): Promise<string> {
  const client = await clientOf(key), body = {
    model: MAKE.clip.model, store: true, input: [{type: 'text' as const, text: prompt}],
    response_format: {type: 'video' as const, aspect_ratio: ratioOf(side), resolution: '720p' as const, duration: `${seconds}s`, delivery: 'uri' as const},
  };
  let id: string | null = null;
  try {
    const {id: made} = await client.interactions.create({...body, background: true}, once(signal));
    onId(id = made);
    return id;
  } catch (e) {
    // 받지 않겠다고 한 요청에는 돈이 나가지 않는다. 다른 방법으로 한 번 더 시킨다
    const why = trouble(e);
    if (why.kind !== 'request') throw why;
  }
  try {
    for await (const e of await client.interactions.create({...body, stream: true, automatic_continuation: false}, once(signal))) {
      if (e.event_type === 'interaction.created' && !id) onId(id = e.interaction.id);
      if (e.event_type === 'error') throw REFUSED.test(e.error?.code ?? '') ? new Ended('refused') : troubleOf({code: e.error?.code ?? 'api_error', text: e.error?.message});
    }
  } catch (e) {
    const why = trouble(e);
    // 번호가 있으면 끊긴 것은 문제가 아니다. 거절된 것이 아니면 그 번호로 결과를 묻는다
    if (!id || why instanceof Ended) throw why;
  }
  if (!id) throw new Trouble('offline');
  return id;
}

/** 시킨 영상 클립을 기다려 받는다. 다시 물어도 요금은 나가지 않는다. 아직이면 null이다 */
export async function takeClip(id: string, key: string, signal: AbortSignal): Promise<Made | null> {
  const client = await clientOf(key), until = Date.now() + waits.most * 1000;
  for (let misses = 0; ; ) {
    signal.throwIfAborted();
    try {
      const got = await client.interactions.get(id, {}, once(AbortSignal.any([signal, AbortSignal.timeout(120_000)]))), video = got.output_video, tokens = tokensOf(got.usage as Usage | undefined);
      misses = 0;
      if (got.status === 'completed') {
        if (!video?.data && !video?.uri) throw new Ended('refused');
        return {bytes: video.data ? Buffer.from(video.data, 'base64') : await fetchFile(video.uri!, key, signal, tokens), tokens};
      }
      if (!['in_progress', 'queued'].includes(got.status)) throw new Ended(failureOf(got as Finished).kind);
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Ended) throw e;
      const why = trouble(e);
      // 묻는 것만 실패했다. 만드는 일은 그 회사에서 이어진다
      if (!['offline', 'busy', 'minute', 'late'].includes(why.kind)) throw why;
      if (++misses >= waits.misses) return null;
    }
    if (Date.now() > until) return null;
    await pause.wait(waits.every * 1000, signal);
  }
}
/** 만든 파일은 그 회사의 주소에서만 받는다. 다른 곳으로 키를 보내지 않는다 */
async function fetchFile(uri: string, key: string, signal: AbortSignal, tokens: MadeTokens | null): Promise<Buffer> {
  const url = URL.canParse(uri) ? new URL(uri) : null;
  if (!url || url.origin !== new URL(hosts.gemini).origin) throw new Unreceived('place', tokens);
  if (!url.searchParams.has('alt')) { if (!url.pathname.endsWith(':download')) url.pathname += ':download'; url.searchParams.set('alt', 'media'); }
  const res = await fetch(url, {headers: {'x-goog-api-key': key}, signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)])});
  // 파일은 만든 뒤에도 준비하는 시간이 있다. 아직이면 잠시 뒤에 다시 묻는다
  if (!res.ok || !res.body) throw new Trouble('busy');
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body) { size += part.length; if (size > waits.biggest) throw new Unreceived('big', tokens); parts.push(part); }
  return Buffer.concat(parts);
}

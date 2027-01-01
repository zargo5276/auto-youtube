import type {Content} from './claude.ts';
import {guardedFetch} from './custom.ts';
import {hosts, fromSdk, parsed, Trouble, type Call, type Reply} from './reply.ts';

/** OpenAI와, OpenAI처럼 부를 수 있는 다른 곳(직접 입력). 부품은 처음 부를 때 불러온다 */

const MOST = 64_000;
const dataUrl = (image: Extract<Content[number], {type: 'image'}>) => `data:${image.source.media_type};base64,${image.source.data}`;
/** 환경 변수의 주소, 조직, 관리자 키를 쓰지 않게 모두 정해 준다. 다시 부르는 일은 ask.ts가 한다 */
const setup = (key: string | null, baseURL: string) => ({apiKey: key ?? 'none', adminAPIKey: null, organization: null, project: null, baseURL, maxRetries: 0, timeout: 20 * 60_000, logLevel: 'off'}) as const;

export async function callOpenAI({guide, content, schema, model, key, signal}: Call): Promise<Reply> {
  const {default: OpenAI} = await import('openai'), client = new OpenAI(setup(key, hosts.openai));
  // 긴 답을 한 번에 기다리면 5분에 연결이 끊긴다. 흘려받아 모은다
  const reply = await client.responses.stream({
    model, instructions: guide, store: false, max_output_tokens: MOST, reasoning: {effort: 'medium'}, text: {format: {type: 'json_schema', name: 'answer', schema, strict: true}},
    input: [{role: 'user', content: content.map((c) => (c.type === 'text' ? {type: 'input_text' as const, text: c.text} : {type: 'input_image' as const, image_url: dataUrl(c), detail: 'auto' as const}))}],
  }, {signal}).finalResponse().catch((e: unknown) => { throw fromSdk(e); });
  const u = reply.usage, cached = u?.input_tokens_details?.cached_tokens ?? 0, tokens = u ? {input: u.input_tokens - cached, output: u.output_tokens, cache_read: cached, cache_write: 0} : null;
  if (reply.status === 'failed') throw fromSdk({error: reply.error ?? {code: 'server_error'}, message: reply.error?.message});
  const parts = reply.output.flatMap((o) => (o.type === 'message' ? o.content : []));
  if (parts.some((p) => p.type === 'refusal') || reply.incomplete_details?.reason === 'content_filter') throw new Trouble('refused', {tokens});
  if (reply.status === 'incomplete') throw new Trouble('cut', {tokens});
  return {answer: parsed(parts.flatMap((p) => (p.type === 'output_text' ? [p.text] : [])).join('')), tokens};
}

/** 직접 입력한 곳. 양식을 지키지 않는 모델이 있어 지침에도 양식을 적는다 */
export async function callCustom({guide, content, schema, model, key, signal}: Call, url: string): Promise<Reply> {
  const {default: OpenAI} = await import('openai'), client = new OpenAI({...setup(key, url), fetch: guardedFetch});
  const reply = await client.chat.completions.create({
    model, response_format: {type: 'json_schema', json_schema: {name: 'answer', strict: true, schema}},
    messages: [
      {role: 'system', content: `${guide}\n\n답은 아래 양식(JSON Schema)에 맞는 JSON 하나로만 한다. 다른 글을 덧붙이지 않는다.\n${JSON.stringify(schema)}`},
      {role: 'user', content: content.some((c) => c.type === 'image') ? content.map((c) => (c.type === 'text' ? c : {type: 'image_url' as const, image_url: {url: dataUrl(c)}})) : content.map((c) => (c.type === 'text' ? c.text : '')).join('\n\n')},
    ],
  }, {signal}).catch((e: unknown) => { throw fromSdk(e); });
  const u = reply.usage, cached = u?.prompt_tokens_details?.cached_tokens ?? 0, tokens = u ? {input: Math.max(0, u.prompt_tokens - cached), output: u.completion_tokens, cache_read: cached, cache_write: 0} : null, one = reply.choices?.[0];
  // OpenRouter는 제공사의 오류를 성공(200)으로 감싸 보내기도 한다
  const inner = (reply as {error?: {code?: unknown; message?: string}}).error;
  if (inner) throw fromSdk({status: typeof inner.code === 'number' ? inner.code : undefined, error: {code: String(inner.code ?? 'server_error')}, message: inner.message});
  if (one?.message.refusal || one?.finish_reason === 'content_filter') throw new Trouble('refused', {tokens});
  if (one?.finish_reason === 'length') throw new Trouble('cut', {tokens});
  return {answer: parsed(one?.message.content), tokens};
}

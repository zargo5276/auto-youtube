import {hosts, fromSdk, parsed, Trouble, type Call, type Reply} from './reply.ts';

/** Claude API. 구독(claude.ts)과 달리 부를 때마다 돈이 나간다. 부품은 처음 부를 때 불러온다 */

/** 생각과 답을 합친 길이의 끝. 16분 대본의 답이 어림 4만 토큰이다 */
const MOST = 64_000;

export async function callAnthropic({guide, content, schema, model, key, signal}: Call): Promise<Reply> {
  const {default: Anthropic} = await import('@anthropic-ai/sdk');
  // 환경 변수의 주소, 토큰, 로그인 정보를 쓰지 않게 모두 정해 준다. 다시 부르는 일은 ask.ts가 한다
  const client = new Anthropic({apiKey: key, authToken: null, baseURL: hosts.anthropic, maxRetries: 0, timeout: 20 * 60_000, logLevel: 'off'});
  const reply = await client.messages.stream({
    model, max_tokens: MOST, system: guide, messages: [{role: 'user', content}], output_config: {effort: 'medium', format: {type: 'json_schema', schema}},
  }, {signal}).finalMessage().catch((e: unknown) => { throw fromSdk(e); });
  const u = reply.usage, tokens = {input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0};
  if (reply.stop_reason === 'refusal') throw new Trouble('refused', {tokens});
  if (reply.stop_reason === 'max_tokens' || reply.stop_reason === 'model_context_window_exceeded') throw new Trouble('cut', {tokens});
  // 양식을 지키지 못했다고 알려 온 답은 버린다. 다시 부르면 될 수 있다
  return {answer: reply.stop_reason === 'end_turn' ? parsed(reply.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')) : undefined, tokens};
}

import {hosts, fromSdk, parsed, Trouble, troubleOf, type Call, type Reply} from './reply.ts';

/** Gemini. 무료와 유료는 키만 다르고 부르는 법이 같다. 부품은 처음 부를 때 불러온다 */

const MOST = 64_000;
const REFUSED = /safety|blocklist|prohibited|recitation|spii|blocked/i;

export async function callGemini({guide, content, schema, model, key, signal, video}: Call): Promise<Reply> {
  const {GoogleGenAI} = await import('@google/genai');
  const client = new GoogleGenAI({apiKey: key!, vertexai: false, httpOptions: {baseUrl: hosts.gemini}});
  let text = '';
  const ended: {status?: string; usage?: Usage}[] = [];
  try {
    // 긴 답을 한 번에 기다리면 5분에 연결이 끊긴다. 흘려받아 모은다. store를 끄면 구글이 대화를 보관하지 않는다
    const events = await client.interactions.create({
      model, system_instruction: guide, store: false, stream: true, automatic_continuation: false, generation_config: {max_output_tokens: MOST, thinking_level: 'medium'},
      response_format: {type: 'text', mime_type: 'application/json', schema},
      // 구간은 static에서만 정할 수 있다. 적지 않으면 1초에 한 장을 본다
      input: [...(video ? [{type: 'video' as const, uri: video.uri, processing: {type: 'static' as const, start_offset: `${video.start}s`, end_offset: `${video.end}s`}}] : []), ...content.map((c) => (c.type === 'text' ? {type: 'text' as const, text: c.text} : {type: 'image' as const, mime_type: c.source.media_type, data: c.source.data}))],
    }, {retries: {strategy: 'none'}, signal});
    for await (const e of events) {
      if (e.event_type === 'step.delta' && e.delta.type === 'text') text += e.delta.text;
      if (e.event_type === 'interaction.completed') ended.push(e.interaction as (typeof ended)[number]);
      if (e.event_type === 'error') throw REFUSED.test(e.error?.code ?? '') ? new Trouble('refused') : troubleOf({code: e.error?.code ?? 'api_error', text: e.error?.message});
    }
  } catch (e) {
    const {error} = e as {error?: {error?: {code?: unknown}}};
    throw typeof error?.error?.code === 'string' && REFUSED.test(error.error.code) ? new Trouble('refused') : fromSdk(e);
  }
  // 끝났다는 알림이 없으면 중간에 끊긴 것이다
  const done = ended.at(-1);
  if (!done) throw new Trouble('offline');
  const u = done.usage, cached = u?.total_cached_tokens ?? 0, tokens = u ? {input: Math.max(0, (u.total_input_tokens ?? 0) - cached), output: (u.total_output_tokens ?? 0) + (u.total_thought_tokens ?? 0), cache_read: cached, cache_write: 0} : null;
  if (done.status === 'incomplete' || done.status === 'requires_continuation') throw new Trouble('cut', {tokens});
  if (done.status !== 'completed') throw new Trouble('busy', {tokens});
  return {answer: parsed(text), tokens};
}
type Usage = {total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number; total_cached_tokens?: number};

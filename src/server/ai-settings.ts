import {z} from 'zod';
import {KEYS, NAME, type Ai, type Choice, type Custom, type KeyName, type Maker} from '../models.ts';
import {errorOf} from './connect/ask.ts';
import {checkAddress, guardedFetch, local} from './connect/custom.ts';
import {KEY, keyOf, saveKey, tailOf} from './connect/keys.ts';
import {hosts, Trouble, troubleOf} from './connect/reply.ts';
import {AppError, readSettings, SERVER_MODE, writeSettings} from './files.ts';

/** 설정 화면에서 AI를 고르고 키를 넣는 일. 키는 그 회사에 0원으로 확인한 뒤에만 저장한다 (docs/30 6-3) */

export const KeyPut = z.strictObject({name: z.enum(KEYS).exclude(['custom']), key: z.string().trim().regex(KEY)});

/** 화면에 보낼 것. 키는 끝 네 글자만 나간다 */
export const aiSetup = () => ({keys: Object.fromEntries(KEYS.map((k) => [k, tailOf(k)])) as Record<KeyName, {tail: string} | null>, /** 이 PC의 AI 프로그램을 쓸 수 있게 켰는가 */ local: local.allowed, /** Claude 구독을 고를 수 있는가. 서버에서는 고를 수 없다 */ plan: !SERVER_MODE});

const List = z.object({data: z.array(z.object({id: z.string()})).optional(), models: z.array(z.object({name: z.string()})).optional()});
const isRouter = (url: string) => new URL(url).hostname === 'openrouter.ai';
/** 모델을 돌리지 않는 주소로 묻는다. 돈과 무료 횟수가 들지 않는다 */
function doorOf(name: KeyName, key: string | null, url: string | undefined): [string, Record<string, string>, string?] {
  // 목소리의 목록만 묻는다. 만들거나 읽지 않아 요금이 없다
  if (name === 'qwen') return [`${hosts.qwen}/api/v1/services/audio/tts/customization`, {authorization: `Bearer ${key}`, 'content-type': 'application/json'}, JSON.stringify({model: 'voice-enrollment', input: {action: 'list_voice', page_index: 0, page_size: 1}})];
  if (name === 'elevenlabs') return [`${hosts.elevenlabs}/v2/voices?page_size=1`, {'xi-api-key': key!}];
  if (name === 'gemini' || name === 'gemini_paid') return [`${hosts.gemini}/v1beta/models?pageSize=1000`, {'x-goog-api-key': key!}];
  if (name === 'anthropic') return [`${hosts.anthropic}/v1/models?limit=1000`, {'x-api-key': key!, 'anthropic-version': '2023-06-01'}];
  if (name === 'tavily') return [`${hosts.tavily}/usage`, {authorization: `Bearer ${key}`}];
  // OpenRouter의 모델 목록은 틀린 키로도 열린다
  return [name === 'openai' ? `${hosts.openai}/models` : isRouter(url!) ? `${url}/key` : `${url}/models`, key ? {authorization: `Bearer ${key}`} : {}];
}
/** verified가 거짓이면 연결은 됐지만 키가 맞는지는 알 수 없는 곳이다 */
export type Checked = {verified: boolean; /** 이 키로 쓸 수 있는 모델 */ models: string[]};
async function look(name: KeyName, key: string | null, url: string | undefined, signal: AbortSignal): Promise<Checked> {
  const [door, headers, body] = doorOf(name, key, url), late = AbortSignal.any([signal, AbortSignal.timeout(20_000)]), get = name === 'custom' ? guardedFetch : fetch;
  try {
    const res = await get(door, {headers, redirect: 'error', signal: late, ...(body && {method: 'POST', body})}).catch((e: unknown) => { throw e instanceof Trouble ? e : new Trouble('offline'); }), text = await res.text().catch(() => '');
    // 모델 목록이 없는 곳도 있다. 연결은 됐으므로 저장하되 확인했다고 말하지 않는다
    if (name === 'custom' && [404, 405].includes(res.status)) return {verified: false, models: []};
    // 기능을 제한한 키일 수 있다. 어떤 답을 주는지 공식 문서에 없어, 키가 틀렸다는 코드가 없으면 두 경우를 함께 알린다
    if (name === 'elevenlabs' && [401, 403].includes(res.status) && !/invalid_api_key|missing_api_key/i.test(text)) throw new AppError('bad_input', 'ElevenLabs가 이 API 키를 받지 않았습니다', '키가 올바르지 않거나, 이 키에 목소리(Voices) 권한이 꺼져 있습니다. ElevenLabs 사이트에서 키의 권한을 확인해 주세요. 저장된 키는 바꾸지 않았습니다.');
    if (!res.ok) throw troubleOf({status: res.status, text, headers: res.headers});
    if (name === 'custom' && isRouter(url!)) return {verified: true, models: []};
    const list = List.safeParse((() => { try { return JSON.parse(text); } catch { return null; } })());
    if (!list.success) { if (name === 'custom') return {verified: false, models: []}; throw new Trouble('busy'); }
    // Gemini의 목록에는 글이 아닌 것(그림, 음성)도 섞여 있다
    const models = [...(list.data.data ?? []).map((m) => m.id), ...(list.data.models ?? []).map((m) => m.name.replace(/^models\//, ''))].filter((id) => /^[\w./:@-]{1,120}$/.test(id) && !/image|tts|embed|audio|veo|lyria|imagen|whisper|dall|realtime|moderation|transcribe|robotics|live/i.test(id));
    return {verified: name !== 'custom' || key !== null, models: [...new Set(models)].sort()};
  } catch (e) {
    signal.throwIfAborted();
    if (!(e instanceof Trouble)) throw e;
    const why = errorOf(e, name, NAME[name]);
    throw new AppError(e.kind === 'key' ? 'bad_input' : why.code, why.message, e.kind === 'key' ? '키를 다시 복사해 넣어 주세요. 저장하지 않았습니다.' : `${why.next.replace(/ ?지금까지 작업은 저장되었습니다\./, '')} 키는 바꾸지 않았습니다.`);
  }
}

export async function setKey({name, key}: z.infer<typeof KeyPut>, signal: AbortSignal): Promise<Checked> {
  const checked = await look(name, key, undefined, signal);
  saveKey(name, key);
  return checked;
}
export function checkKey(name: KeyName, signal: AbortSignal): Promise<Checked> {
  const key = keyOf(name), {ai} = readSettings();
  if (name === 'custom' ? !ai.custom : !key) throw new AppError('not_ready', `${NAME[name]} API 키가 없습니다`, 'API 키를 먼저 넣어 주세요.');
  return look(name, key, ai.custom?.url, signal);
}
/** 주소, 모델, 키를 함께 저장한다. 다른 곳의 주소로 바꾸면 앞의 키를 새 주소로 보내지 않게 지운다 */
export async function setCustom({key, ...sent}: Custom & {key: string | null}, signal: AbortSignal): Promise<Checked> {
  const url = checkAddress(sent.url), old = readSettings().ai.custom, same = old !== null && new URL(old.url).origin === new URL(url).origin, use = key ?? (same ? keyOf('custom') : null);
  const checked = await look('custom', use, url, signal);
  // 확인하는 사이 저장된 키가 바뀌었으면, 지우거나 바꾼 키를 되살리지 않는다
  if (key === null && use !== null && keyOf('custom') !== use) throw new AppError('changed', '확인하는 사이 저장된 키가 바뀌었습니다', '키를 직접 넣고 다시 저장해 주세요.');
  const settings = readSettings(), custom = {...sent, url}, follow = (c: Choice): Choice => (c.maker === 'custom' ? {maker: 'custom', model: custom.model} : c);
  // 도중에 꺼져도 앞의 주소와 새 키가 함께 남지 않게, 다른 곳이면 키를 비우고 주소를 바꾼 뒤에 넣는다
  if (settings.ai.custom && new URL(settings.ai.custom.url).origin !== new URL(url).origin) saveKey('custom', null);
  writeSettings({...settings, ai: {main: follow(settings.ai.main), light: follow(settings.ai.light), custom}});
  if (use !== keyOf('custom')) saveKey('custom', use);
  return checked;
}
/** 쓰고 있던 키를 지워도 다른 AI로 저절로 바꾸지 않는다. 화면이 키가 없다고 알린다 */
export function removeKey(name: KeyName) {
  const settings = readSettings();
  if (name === 'custom') {
    if ([settings.ai.main, settings.ai.light].some((c) => c.maker === 'custom')) throw new AppError('not_ready', '지금 쓰고 있는 AI입니다', '다른 AI를 먼저 고른 뒤 삭제해 주세요.');
    writeSettings({...settings, ai: {...settings.ai, custom: null}});
  }
  saveKey(name, null);
}

const needs = (maker: Maker): KeyName | null => (maker === 'claude' ? null : maker);
export function chooseAi({main, light, agreed}: Omit<Ai, 'custom'> & {agreed: boolean}) {
  const settings = readSettings(), makers = [...new Set([main.maker, light.maker])], {custom} = settings.ai;
  // 구독은 그 사람의 PC에서만 쓴다. 서버에서 고르면 회원이 운영자의 구독을 쓰게 된다
  if (SERVER_MODE && makers.includes('claude')) throw new AppError('not_ready', '서버에서는 Claude 구독을 쓸 수 없습니다', 'API 키로 쓰는 AI를 골라 주세요. 지금 설정은 그대로 있습니다.');
  for (const maker of makers) {
    const key = needs(maker);
    if (maker === 'custom' ? !custom : key && !keyOf(key)) throw new AppError('not_ready', `${NAME[maker]} ${maker === 'custom' ? '주소가' : 'API 키가'} 없습니다`, '키를 먼저 넣어 주세요. 지금 설정은 그대로 있습니다.');
  }
  // 대본과 조사를 다른 AI가 하면 웹 검색에 Tavily를 쓴다
  if (main.maker !== 'claude' && !keyOf('tavily')) throw new AppError('not_ready', '웹 검색에 쓸 Tavily API 키가 없습니다', 'Tavily 키를 먼저 넣어 주세요. 지금 설정은 그대로 있습니다.');
  const before = [settings.ai.main.maker, settings.ai.light.maker];
  if (makers.includes('gemini') && !before.includes('gemini') && !agreed) throw new AppError('not_ready', '무료 Gemini의 안내를 확인하지 않았습니다', '안내를 읽고 확인을 눌러 주세요.');
  const fixed = (c: Choice): Choice => (c.maker === 'custom' ? {maker: 'custom', model: custom!.model} : c);
  writeSettings({...settings, ai: {main: fixed(main), light: fixed(light), custom}});
}

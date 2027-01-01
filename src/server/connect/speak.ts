import {SPEAK, type Speaker} from '../../models.ts';
import type {Clone} from '../../schema.ts';
import {pause} from './found.ts';
import {hosts} from './reply.ts';

/**
 * 내 목소리로 읽는 회사에 보내는 요청. 여기서만 모양이 다르고, 부르는 쪽은 회사를 모른다. 2026-12-31에 공식 문서에서 확인했고, 진짜 키로는 확인하지 않았다.
 * Qwen: https://www.alibabacloud.com/help/en/model-studio/voice-clone-design-http-api https://www.alibabacloud.com/help/en/model-studio/qwen-audio-tts-http-api https://www.alibabacloud.com/help/en/model-studio/error-code
 *   업무 공간마다 다른 새 주소를 권하지만, 키만으로 되는 앞의 주소(dashscope-intl, 싱가포르)도 계속 된다고 적혀 있어 그것을 쓴다.
 * ElevenLabs: https://elevenlabs.io/docs/api-reference/voices/ivc/create https://elevenlabs.io/docs/api-reference/text-to-speech/convert https://elevenlabs.io/docs/api-reference/voices/delete https://elevenlabs.io/docs/api-reference/voices/get https://elevenlabs.io/docs/api-reference/voices/search https://elevenlabs.io/docs/eleven-api/resources/errors
 */

/** scope 키에 이 기능의 권한이 없음, unsure 키가 틀렸는지 권한이 없는지 답만으로 모름, gone 그쪽에 없는 목소리, audio 샘플을 받지 않음, full 만들 수 있는 목소리의 수가 참, broken 받았지만 쓸 수 없는 음성. 나머지는 reply.ts와 같다 */
export type Why = 'refused' | 'minute' | 'day' | 'money' | 'key' | 'scope' | 'unsure' | 'denied' | 'model' | 'request' | 'gone' | 'audio' | 'full' | 'busy' | 'late' | 'offline' | 'broken';
/** 돈이 나갔는가. 처음부터 받지 않은 요청은 나가지 않는다. 받은 뒤에 끊긴 것은 그 회사만 안다 */
export type Paid = 'no' | 'maybe' | 'yes';
export type Tokens = {input: number; output: number};
export class SpeakTrouble extends Error {
  why: Why; paid: Paid; tokens: Tokens | null; /** 다시 해도 되는 때까지 남은 초 */ wait: number | null;
  constructor(why: Why, paid: Paid = ['busy', 'late', 'offline'].includes(why) ? 'maybe' : why === 'broken' ? 'yes' : 'no', {tokens = null, wait = null}: {tokens?: Tokens | null; wait?: number | null} = {}) {
    super(why);
    this.why = why; this.paid = paid; this.tokens = tokens; this.wait = wait;
  }
}

const MB = 1024 * 1024;
type Answer = {status: number; bytes: Buffer; json: any; wait: number | null};
/** 정해진 크기와 시간 안에서만 받는다. 다른 주소로 넘기는 답은 따라가지 않는다 */
async function send(url: string, init: RequestInit, {signal, seconds, most = 4}: {signal: AbortSignal; seconds: number; most?: number}): Promise<Answer> {
  const late = AbortSignal.timeout(seconds * 1000);
  try {
    const res = await fetch(url, {...init, redirect: 'error', signal: AbortSignal.any([signal, late])}), parts: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) { size += chunk.length; if (size > most * MB) throw new SpeakTrouble('broken'); parts.push(chunk); }
    const bytes = Buffer.concat(parts), after = Number(res.headers.get('retry-after') || NaN);
    return {status: res.status, bytes, json: (() => { try { return JSON.parse(bytes.toString('utf8')); } catch { return null; } })(), wait: Number.isFinite(after) ? Math.max(1, after) : null};
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof SpeakTrouble) throw e;
    if (late.aborted) throw new SpeakTrouble('late');
    // 연결을 맺지 못했으면 보낸 것이 없다
    const code = String((e as {cause?: {code?: unknown}}).cause?.code ?? '');
    throw new SpeakTrouble('offline', ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code) ? 'no' : 'maybe');
  }
}

/** 오류의 글에는 키나 보낸 글이 섞일 수 있어 가르는 데만 쓰고 버린다 */
function troubleOf({status, json, wait}: Answer): SpeakTrouble {
  const d = json?.detail, code = [json?.code, d?.code, d?.status, d?.type].filter((x) => typeof x === 'string').join(' '), text = `${code} ${typeof json?.message === 'string' ? json.message : ''} ${typeof d?.message === 'string' ? d.message : ''}`;
  const why = ((): Why => {
    if (/ResourceNotExist|VoiceNotFound|voice_not_found|voice_does_not_exist|engine (?:return )?error\D{0,20}418/i.test(text)) return 'gone';
    if (/AllocationQuota|voice_limit|voice_add_edit/i.test(text)) return 'full';
    if (status === 402 || /Arrearage|insufficient_credits|quota_exceeded|payment_required/i.test(text)) return 'money';
    if (/subscription_required|instant_voice_cloning|paid_plan/i.test(text)) return 'denied';
    if (/InvalidApiKey|invalid_api_key|missing_api_key/i.test(text)) return 'key';
    if (/insufficient_permissions|missing_permissions/i.test(text)) return 'scope';
    // ElevenLabs는 기능을 제한한 키에 어떤 답을 주는지 문서에 적지 않았다
    if (status === 401) return json?.code ? 'key' : 'unsure';
    if (/DataInspection|content_policy|moderation|blocked/i.test(text)) return 'refused';
    if (/^Audio\.|UnsupportedFileFormat|TooLargePayload|InputDownloadFailed|invalid_audio|audio_too/i.test(text)) return 'audio';
    if (status === 429) return (wait ?? 0) > 3600 ? 'day' : 'minute';
    if (status === 403) return 'denied';
    if (status === 404 || /ModelNotFound|model_not_found/i.test(text)) return 'model';
    return status >= 400 && status < 500 && status !== 408 ? 'request' : 'busy';
  })();
  return new SpeakTrouble(why, undefined, {wait});
}
const good = (a: Answer) => { if (a.status < 200 || a.status > 299) throw troubleOf(a); return a; };
const bearer = (key: string) => ({authorization: `Bearer ${key}`, 'content-type': 'application/json'});
/** 앞이 WAV나 MP3인 것만 소리로 본다 */
const isSound = (b: Buffer) => (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE' ? 'wav' as const : b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) ? 'mp3' as const : null);

export type Sample = {bytes: Buffer; type: 'wav' | 'mp3'};
export type Spoken = {bytes: Buffer; type: 'wav' | 'mp3'; tokens: Tokens | null};
type Door = {
  /** 목소리를 만든다. tag는 우리가 지은 번호이고, 이용자가 적은 이름은 보내지 않는다 */ make: (o: {sample: Sample; tag: string; model: string; key: string; signal: AbortSignal}) => Promise<{remote: string; state: Clone['state']}>;
  /** 쓸 수 있는가 */ look: (remote: string, key: string, signal: AbortSignal) => Promise<'waiting' | 'verify' | 'ready' | 'gone' | 'failed'>;
  /** 답을 받지 못한 목소리를 번호로 찾는다 */ find: (tag: string, key: string, signal: AbortSignal) => Promise<string | null>;
  drop: (remote: string, key: string, signal: AbortSignal) => Promise<void>;
  speak: (o: {text: string; remote: string; model: string; key: string; signal: AbortSignal; most: number}) => Promise<Spoken>;
};

/* ───────── Qwen ───────── */

const enroll = async (input: Record<string, unknown>, key: string, signal: AbortSignal, seconds = 60) => good(await send(`${hosts.qwen}/api/v1/services/audio/tts/customization`, {method: 'POST', headers: bearer(key), body: JSON.stringify({model: 'voice-enrollment', input})}, {signal, seconds})).json;
/** 결과 파일은 알리바바의 저장소에 24시간 놓인다. 그 밖의 주소는 받지 않는다 */
function resultUrl(text: unknown) {
  const url = typeof text === 'string' && URL.canParse(text) ? new URL(text) : null, own = url && url.origin === new URL(hosts.qwen).origin;
  if (!url || (!own && !/(^|\.)aliyuncs\.com$/.test(url.hostname))) throw new SpeakTrouble('broken');
  if (!own) url.protocol = 'https:';
  return url.href;
}
const qwen: Door = {
  async make({sample, tag, model, key, signal}) {
    const {output} = await enroll({action: 'create_voice', target_model: model, prefix: tag, audio: `data:audio/${sample.type === 'wav' ? 'wav' : 'mpeg'};base64,${sample.bytes.toString('base64')}`, language_hints: ['ko'], max_prompt_audio_length: SPEAK.qwen.sample[1]}, key, signal, 120);
    // 만들어졌는데 번호가 없으면 그쪽에 남았을 수 있다
    if (typeof output?.voice_id !== 'string') throw new SpeakTrouble('busy');
    return {remote: output.voice_id, state: 'waiting'};
  },
  async look(remote, key, signal) {
    try {
      const {output} = await enroll({action: 'query_voice', voice_id: remote}, key, signal);
      return output?.status === 'OK' ? 'ready' : output?.status === 'UNDEPLOYED' ? 'failed' : 'waiting';
    } catch (e) { if (e instanceof SpeakTrouble && e.why === 'gone') return 'gone'; throw e; }
  },
  async find(tag, key, signal) {
    const {output} = await enroll({action: 'list_voice', prefix: tag, page_index: 0, page_size: 10}, key, signal);
    const found = (output?.voice_list as {voice_id?: unknown}[] | undefined)?.find((v) => typeof v.voice_id === 'string' && v.voice_id.includes(`-${tag}-`));
    return (found?.voice_id as string | undefined) ?? null;
  },
  async drop(remote, key, signal) { await enroll({action: 'delete_voice', voice_id: remote}, key, signal); },
  async speak({text, remote, model, key, signal, most}) {
    const {json} = good(await send(`${hosts.qwen}/api/v1/services/audio/tts/SpeechSynthesizer`, {method: 'POST', headers: bearer(key), body: JSON.stringify({model, input: {text, voice: remote, format: 'wav', sample_rate: 24000, language_hints: ['ko']}})}, {signal, seconds: 180}));
    const {input_tokens: input, output_tokens: output} = json?.usage ?? {}, tokens = Number.isFinite(input) && Number.isFinite(output) ? {input: Number(input), output: Number(output)} : null;
    // 여기부터는 요금이 나갔다. 파일을 받지 못하면 같은 주소로 다시 받아 두 번 시키지 않는다
    let url: string;
    try { url = resultUrl(json?.output?.audio?.url); } catch { throw new SpeakTrouble('broken', 'yes', {tokens}); }
    for (let left = 2; ; left--) {
      try {
        const {bytes, status} = await send(url, {}, {signal, seconds: 60, most}), type = isSound(bytes);
        if (status !== 200) throw new SpeakTrouble('busy');
        if (!type) throw new SpeakTrouble('broken');
        return {bytes, type, tokens};
      } catch (e) {
        signal.throwIfAborted();
        if (!(e instanceof SpeakTrouble)) throw e;
        if (left === 0 || e.why === 'broken') throw new SpeakTrouble('broken', 'yes', {tokens});
        await pause.wait(1000, signal);
      }
    }
  },
};

/* ───────── ElevenLabs ───────── */

const voices = () => `${hosts.elevenlabs}/v1/voices`;
const elevenlabs: Door = {
  async make({sample, tag, key, signal}) {
    const form = new FormData();
    form.set('name', tag);
    form.set('remove_background_noise', 'false');
    form.set('files', new Blob([new Uint8Array(sample.bytes)], {type: sample.type === 'mp3' ? 'audio/mpeg' : 'audio/wav'}), `sample.${sample.type}`);
    const {json} = good(await send(`${voices()}/add`, {method: 'POST', headers: {'xi-api-key': key}, body: form}, {signal, seconds: 180}));
    if (typeof json?.voice_id !== 'string') throw new SpeakTrouble('busy');
    return {remote: json.voice_id, state: json.requires_verification === true ? 'verify' : 'ready'};
  },
  async look(remote, key, signal) {
    try {
      const {json} = good(await send(`${voices()}/${encodeURIComponent(remote)}`, {headers: {'xi-api-key': key}}, {signal, seconds: 30})), v = json?.voice_verification;
      return v?.requires_verification === true && v.is_verified !== true ? 'verify' : 'ready';
    } catch (e) { if (e instanceof SpeakTrouble && (e.why === 'gone' || e.why === 'model')) return 'gone'; throw e; }
  },
  async find(tag, key, signal) {
    const {json} = good(await send(`${hosts.elevenlabs}/v2/voices?${new URLSearchParams({search: tag, page_size: '100'})}`, {headers: {'xi-api-key': key}}, {signal, seconds: 30}));
    const found = (json?.voices as {voice_id?: unknown; name?: unknown}[] | undefined)?.find((v) => v.name === tag && typeof v.voice_id === 'string');
    return (found?.voice_id as string | undefined) ?? null;
  },
  async drop(remote, key, signal) { good(await send(`${voices()}/${encodeURIComponent(remote)}`, {method: 'DELETE', headers: {'xi-api-key': key}}, {signal, seconds: 60})); },
  async speak({text, remote, model, key, signal, most}) {
    // 언어를 정하는 칸은 Multilingual v2가 받지 않는다
    const {bytes} = good(await send(`${hosts.elevenlabs}/v1/text-to-speech/${encodeURIComponent(remote)}?output_format=mp3_44100_128`, {method: 'POST', headers: {'xi-api-key': key, 'content-type': 'application/json'}, body: JSON.stringify({text, model_id: model, ...(model !== 'eleven_multilingual_v2' && {language_code: 'ko'})})}, {signal, seconds: 180, most}));
    const type = isSound(bytes);
    if (!type) throw new SpeakTrouble('broken');
    return {bytes, type, tokens: null};
  },
};

export const DOOR: Record<Speaker, Door> = {qwen, elevenlabs};
/** 지웠으면 참, 그쪽에서 찾지 못했으면 거짓. 찾지 못한 것을 지웠다고 하지 않는다 */
export async function dropRemote(maker: Speaker, remote: string, key: string, signal: AbortSignal): Promise<boolean> {
  try { await DOOR[maker].drop(remote, key, signal); return true; } catch (e) {
    if (e instanceof SpeakTrouble && (e.why === 'gone' || (maker === 'elevenlabs' && e.why === 'model'))) return false;
    throw e;
  }
}

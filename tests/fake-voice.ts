import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {listenAnywhere} from '../src/server/port.ts';

/** 내 목소리로 읽는 가짜 회사 둘. 길과 양식은 2026-12-31에 공식 문서에서 옮겼다. 진짜 키로 확인한 것은 아니다. 할 답은 plan에 차례로 적고, 비면 잘 된 답을 낸다 */
export const VOICE_KEYS = {qwen: 'fake-qwen-voice-key-GGG7', elevenlabs: 'sk_fake_eleven_voice_key_HHH8'};
/** 같은 회사의 다른 계정. 키는 맞지만 앞의 계정에 만든 목소리는 없다 */
export const OTHER_KEYS = {qwen: 'fake-qwen-other-key-JJJ9', elevenlabs: 'sk_fake_eleven_other_key_KKK0'};
/** 앞의 계정에서 새로 만든 키 */
export const NEW_KEYS = {qwen: 'fake-qwen-newer-key-LLL1', elevenlabs: 'sk_fake_eleven_newer_key_MMM2'};
export type VoiceAct = 'slow' | 'scope' | 'locked' | 'drop' | 'dropAfter' | 'busy' | 'minute' | 'money' | 'key' | 'refuse' | 'full' | 'plan' | 'gone' | 'badAudio' | 'silent' | 'short' | 'hang' | 'lostFile' | 'noTokens' | 'notSound' | 'elsewhere';
type Got = {path: string; method: string; headers: http.IncomingHttpHeaders; raw: Buffer; body: any};

/** 문장처럼 소리와 쉼이 번갈아 나오는 WAV. 사람의 목소리가 아니다 */
export function speech(seconds: number, {rate = 24000, loud = 0.3, noise = 0.0005, clip = 0}: {rate?: number; loud?: number; noise?: number; /** 끝까지 찬 곳의 수 */ clip?: number} = {}) {
  const n = Math.round(rate * seconds), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    const t = i / rate, on = t % 2.5 < 2.1, wave = [1, 2, 3, 5].reduce((sum, k) => sum + Math.sin(2 * Math.PI * 160 * k * t) / k, 0) / 1.8, shape = on ? 0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t) : 0;
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, wave * shape * loud + (seed / 2147483647 - 0.5) * 2 * noise)) * 32767), 44 + i * 2);
  }
  for (let c = 0; c < clip; c++) for (let i = 0; i < 6; i++) b.writeInt16LE(32767, 44 + (Math.round((c + 1) * 1.3 * rate) + i) * 2);
  return b;
}

/** 표본율이 같은 WAV를 차례로 잇는다 */
export function joined(rate: number, ...parts: Buffer[]) { return wavOf(rate, 1, Buffer.concat(parts.map((p) => p.subarray(44)))); }
/** 왼쪽에만 소리가 있는 스테레오 */
export function leftOnly(rate: number, mono: Buffer) { const data = mono.subarray(44), out = Buffer.alloc(data.length * 2); for (let i = 0; i < data.length; i += 2) data.copy(out, i * 2, i, i + 2); return wavOf(rate, 2, out); }
function wavOf(rate: number, channels: number, data: Buffer) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + data.length, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(data.length, 40);
  return Buffer.concat([b, data]);
}

export async function fakeVoices() {
  const got: Got[] = [], plan: VoiceAct[] = [], state = {/** 목소리가 준비될 때까지 묻는 횟수 */ polls: 1, verify: false, qwen: new Map<string, number>(), eleven: new Map<string, string>(), files: new Map<string, {bytes: Buffer; fails: number}>()}, elsewhere = {qwen: new Map<string, number>(), eleven: new Map<string, string>()};
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (b: Buffer) => parts.push(b));
    req.on('end', async () => {
      const raw = Buffer.concat(parts), {pathname: path, searchParams} = new URL(req.url!, 'http://x'), h = req.headers, body = String(h['content-type']).includes('json') && raw.length ? JSON.parse(raw.toString()) : null;
      got.push({path, method: req.method!, headers: h, raw, body});
      const send = (status: number, json: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, {'content-type': 'application/json', ...headers}); res.end(JSON.stringify(json)); };
      const file = /^\/files\/(.+)$/.exec(path)?.[1];
      if (file) {
        const f = state.files.get(file);
        if (!f || f.fails-- > 0) return void req.socket.destroy();
        res.writeHead(200, {'content-type': 'audio/wav'});
        return res.end(f.bytes);
      }
      const qwen = path.startsWith('/api/v1/'), fail = (status: number, code: string, message: string, headers?: Record<string, string>) => send(status, qwen ? {code, message, request_id: 'r'} : {detail: {type: code, code, message, status: code}}, headers);
      const key = qwen ? String(h.authorization).replace('Bearer ', '') : h['xi-api-key'];
      // 회사가 오류 글에 키를 되풀이해도 밖으로 새지 않아야 한다
      const maker = qwen ? 'qwen' as const : 'elevenlabs' as const, mine = key === OTHER_KEYS[maker] ? elsewhere : state;
      if (![VOICE_KEYS[maker], OTHER_KEYS[maker], NEW_KEYS[maker]].includes(String(key))) return fail(401, qwen ? 'InvalidApiKey' : 'invalid_api_key', `Invalid API-key provided: ${key}`);
      const asking = req.method === 'GET' || ['list_voice', 'query_voice'].includes(body?.input?.action), /** 키를 확인할 때는 locked만 쓴다 */ checking = /\/v2\/voices\?page_size=1$/.test(req.url!) && plan[0] === 'locked', act = asking && !checking ? undefined : plan.shift();
      if (act === 'drop') return void req.socket.destroy();
      if (act === 'hang') return;
      if (act === 'slow') await new Promise((ok) => setTimeout(ok, 1200));
      if (act === 'scope') return fail(403, 'insufficient_permissions', 'x');
      if (act === 'locked') return fail(401, 'unauthorized', 'x');
      if (act === 'busy') return fail(503, qwen ? 'ServiceUnavailable' : 'internal_error', 'overloaded');
      if (act === 'minute') return fail(429, qwen ? 'Throttling.RateQuota' : 'concurrent_limit_exceeded', 'slow down', {'retry-after': '0.01'});
      if (act === 'money') return qwen ? fail(400, 'Arrearage', 'overdue') : fail(402, 'insufficient_credits', 'no credits');
      if (act === 'key') return fail(401, qwen ? 'InvalidApiKey' : 'invalid_api_key', 'x');
      if (act === 'refuse') return fail(400, qwen ? 'DataInspectionFailed' : 'content_policy', 'x');
      if (act === 'full') return qwen ? fail(429, 'Throttling.AllocationQuota', 'x') : fail(400, 'voice_limit_reached', 'x');
      if (act === 'plan') return fail(403, qwen ? 'AccessDenied' : 'subscription_required', 'x');
      if (act === 'gone') return qwen ? fail(400, 'BadRequest.VoiceNotFound', 'x') : fail(404, 'voice_not_found', 'x');
      if (act === 'badAudio') return fail(400, qwen ? 'Audio.AudioShortError' : 'invalid_audio', 'x');
      const sound = (text: string) => { const n = text.replace(/\s/g, '').length; return act === 'silent' ? speech(n / 6, {loud: 0, noise: 0}) : act === 'short' ? speech(0.05) : act === 'notSound' ? Buffer.from('<html>오류</html>') : speech(Math.max(0.6, n / 6)); };
      if (qwen && path.endsWith('/customization')) {
        const {action, voice_id: id, prefix, target_model: model} = body.input;
        if (action === 'create_voice') {
          const made = `${model}-${prefix}-${mine.qwen.size + 1}`;
          mine.qwen.set(made, state.polls);
          return act === 'dropAfter' ? void req.socket.destroy() : send(200, {request_id: 'r', output: {voice_id: made}, usage: {count: 1}});
        }
        if (action === 'list_voice') return send(200, {request_id: 'r', output: {voice_list: [...mine.qwen.keys()].filter((v) => !prefix || v.includes(`-${prefix}-`)).map((voice_id) => ({voice_id, status: 'OK'}))}});
        if (!mine.qwen.has(id)) return fail(400, 'BadRequest.ResourceNotExist', 'x');
        if (action === 'delete_voice') { mine.qwen.delete(id); return send(200, {request_id: 'r', output: {}}); }
        const left = mine.qwen.get(id)!;
        mine.qwen.set(id, left - 1);
        return send(200, {request_id: 'r', output: {status: left > 0 ? 'DEPLOYING' : state.polls < 0 ? 'UNDEPLOYED' : 'OK'}});
      }
      if (qwen) {
        if (!mine.qwen.has(body.input.voice)) return fail(400, 'InvalidParameter', '[tts:]Engine return error code: 418');
        const name = `${state.files.size + 1}.wav`;
        state.files.set(name, {bytes: sound(body.input.text), fails: act === 'lostFile' ? 9 : 1});
        return send(200, {request_id: 'r', output: {finish_reason: 'stop', audio: {data: '', id: 'a', expires_at: 1, url: act === 'elsewhere' ? 'http://192.168.0.1/a.wav' : `http://${h.host}/files/${name}`}}, usage: act === 'noTokens' ? {} : {input_tokens: 40, output_tokens: 100, total_tokens: 140}});
      }
      if (path === '/v1/voices/add') {
        const id = `el${mine.eleven.size + 1}`;
        mine.eleven.set(id, /name="name"\r\n\r\n([^\r]+)/.exec(raw.toString('latin1'))![1]!);
        return act === 'dropAfter' ? void req.socket.destroy() : send(200, {voice_id: id, requires_verification: state.verify});
      }
      if (path === '/v2/voices') return send(200, {voices: [...mine.eleven].filter(([, name]) => name.includes(searchParams.get('search') ?? '')).map(([voice_id, name]) => ({voice_id, name})), has_more: false});
      const id = /^\/v1\/(?:voices|text-to-speech)\/([^/]+)$/.exec(path)?.[1] ?? '';
      if (!mine.eleven.has(id)) return fail(404, 'voice_not_found', 'x');
      if (req.method === 'DELETE') { mine.eleven.delete(id); return send(200, {status: 'ok'}); }
      if (req.method === 'GET') return send(200, {voice_id: id, voice_verification: {requires_verification: state.verify, is_verified: false}});
      res.writeHead(200, {'content-type': 'audio/mpeg'});
      return res.end(sound(body.text));
    });
  });
  await listenAnywhere(server, '127.0.0.1');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {got, plan, state, url, hosts: {qwen: url, elevenlabs: url}, close: () => { server.closeAllConnections(); return new Promise<void>((ok) => server.close(() => ok())); }};
}

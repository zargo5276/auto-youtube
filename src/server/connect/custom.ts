import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {AppError} from '../files.ts';
import {isPublic} from './download.ts';
import {Trouble} from './reply.ts';

/**
 * 직접 입력한 AI 주소. 서버가 대신 요청을 보내므로 안쪽 주소를 두드리는 구멍이 되지 않게 한다 (docs/30 6장).
 * 바깥의 https만 받는다. 이 PC에서 도는 프로그램(Ollama 등)은 --local-ai로 켰을 때만 받고, 집 안의 다른 기기는 언제나 거절한다.
 */
export const local = {allowed: process.argv.includes('--local-ai')};
/** 검사에서 바꿔 끼우는 자리 */
export const names = {lookup: (host: string) => dns.lookup(host, {all: true})};

const bare = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');
const isLoop = (ip: string) => (net.isIPv4(ip) ? ip.startsWith('127.') : ip === '::1');
/** 주소에 이 PC라고 적었는가. 바깥 이름이 이 PC를 가리키는 것은 여기에 들지 않는다 */
const isHere = (url: URL) => bare(url) === 'localhost' || isLoop(bare(url));

/** 저장하기 전에 보는 모양. 뒤의 빗금을 뗀 주소를 준다 */
export function checkAddress(text: string): string {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null, bad = (next: string) => new AppError('bad_input', '사용할 수 없는 주소입니다', next);
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw bad('https://로 시작하는 주소를 넣어 주세요.');
  if (url.username || url.password || url.search || url.hash) throw bad('주소에 아이디, 비밀번호, ?, #을 넣지 마세요. API 키는 아래 칸에 넣어 주세요.');
  if (isHere(url) ? !local.allowed : url.protocol !== 'https:' || (net.isIP(bare(url)) !== 0 && !isPublic(bare(url)))) throw bad(local.allowed ? '인터넷의 https 주소나 이 PC의 주소(localhost)만 쓸 수 있습니다.' : '인터넷의 https 주소만 쓸 수 있습니다.');
  return url.href.replace(/\/+$/, '');
}

async function place(url: URL) {
  const host = bare(url), here = isHere(url), found = net.isIP(host) ? [{address: host, family: net.isIP(host)}] : await names.lookup(host).catch(() => { throw new Trouble('offline'); });
  // 저장한 뒤에 이름이 안쪽을 가리키게 바뀌어도, 풀어 나온 IP를 보고 바로 그 IP로 잇는다. 하나라도 안쪽이면 거절한다
  if (!found.length || (here ? !local.allowed || !found.every((f) => isLoop(f.address)) : url.protocol !== 'https:' || !found.every((f) => isPublic(f.address)))) throw new Trouble('denied');
  return found.find((f) => f.family === 4) ?? found[0]!;
}

const MOST = 20 * 1024 * 1024;
/** 부품이 쓰는 fetch 자리에 넣는다. 다른 주소로 넘기는 답(redirect)은 따라가지 않는다 */
export async function guardedFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input), {address, family} = await place(url), {signal, body} = init;
  if (body !== undefined && body !== null && typeof body !== 'string') throw new Trouble('request');
  return new Promise<Response>((done, fail) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method: init.method ?? 'GET', headers: {...Object.fromEntries(new Headers(init.headers)), 'accept-encoding': 'identity', ...(body && {'content-length': Buffer.byteLength(body)})}, signal: signal ?? undefined, agent: false,
      lookup: (_host, options, give) => { if (options.all) give(null, [{address, family}]); else give(null, address, family); },
    }, (res) => {
      const parts: Buffer[] = [], status = res.statusCode ?? 0;
      let size = 0;
      if (status >= 300 && status < 400) { request.destroy(); return fail(new Trouble('request')); }
      res.on('data', (part: Buffer) => { size += part.length; if (size > MOST) { request.destroy(); fail(new Trouble('request')); } else parts.push(part); });
      res.on('error', fail);
      res.on('end', () => {
        const headers = new Headers();
        for (const name of ['content-type', 'retry-after', 'x-ratelimit-reset']) { const value = res.headers[name]; if (typeof value === 'string') headers.set(name, value); }
        done(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(parts), {status: status >= 200 ? status : 502, headers}));
      });
    });
    request.on('error', fail);
    request.end(body ?? undefined);
  });
}

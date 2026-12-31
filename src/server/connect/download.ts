import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import {AppError} from '../files.ts';

/**
 * 바깥 주소를 안전하게 받는다. 주소는 AI나 웹 페이지, 이용자가 준 것이라 믿지 않는다.
 * 이 PC와 집 안의 주소는 거절한다. 이름을 풀어 나온 IP를 검사하고 바로 그 IP로 이어서, 검사한 뒤에 이름이 다른 곳을 가리키게 바뀌어도 소용없다.
 * 넘겨진 주소(redirect)도 처음부터 다시 검사한다.
 */

/** 연락처를 넣지 않은 일반 이름. 사용자와 프로젝트를 드러내지 않는다 */
const HEADERS = {'user-agent': 'Mozilla/5.0 (compatible; ResearchReader/1.0)', 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'ko,en;q=0.8'};
const HOPS = 5;

const inside = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) inside.addSubnet(ip, bits, 'ipv4');
// 안에 IPv4 주소를 숨길 수 있는 것(6to4, Teredo)도 막는다
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) inside.addSubnet(ip, bits, 'ipv6');
const world = new net.BlockList();
world.addSubnet('2000::', 3, 'ipv6');

/** 누구나 쓰는 인터넷 주소인가 */
export function isPublic(ip: string) {
  if (net.isIPv4(ip)) return !inside.check(ip, 'ipv4');
  return net.isIPv6(ip) && world.check(ip, 'ipv6') && !inside.check(ip, 'ipv6');
}

const refused = () => new AppError('bad_input', '열 수 없는 주소입니다', '인터넷에 공개된 http 또는 https 주소를 넣어 주세요.');
const failed = () => new AppError('broken', '주소를 열지 못했습니다', '주소를 확인하거나 글을 직접 붙여넣어 주세요.');
const tooBig = () => new AppError('broken', '내용이 너무 큽니다', '필요한 부분만 붙여넣어 주세요.');

export type Limits = {bytes: number; seconds: number; signal?: AbortSignal};
type Reply = {status: number; location: string | null; type: string; bytes: Buffer};

/** 검사에서 바꿔 끼우는 자리 */
export const network = {isPublic, lookup: (host: string) => dns.lookup(host, {all: true}), open};

async function addressOf(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = net.isIP(host) ? [{address: host, family: net.isIP(host)}] : await network.lookup(host).catch(() => { throw failed(); });
  // 여럿 가운데 하나라도 안쪽이면 거절한다
  if (!found.length || found.some((f) => !network.isPublic(f.address))) throw refused();
  return found[0]!;
}

async function open(url: URL, {bytes: max}: Limits, signal: AbortSignal): Promise<Reply> {
  const {address, family} = await addressOf(url);
  return new Promise<Reply>((done, fail) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      headers: HEADERS, signal, agent: false,
      lookup: (_host, options, give) => { if (options.all) give(null, [{address, family}]); else give(null, address, family); },
    }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      const stop = (e: Error) => { request.destroy(); fail(e); };
      if (Number(res.headers['content-length']) > max) return stop(tooBig());
      res.on('data', (part: Buffer) => { size += part.length; if (size > max) stop(tooBig()); else parts.push(part); });
      res.on('error', fail);
      res.on('end', () => {
        try {
          done({status: res.statusCode ?? 0, location: res.headers.location ?? null, type: res.headers['content-type'] ?? '', bytes: unpack(Buffer.concat(parts), res.headers['content-encoding'], max)});
        } catch (e) { fail(e as Error); }
      });
    });
    request.on('error', fail);
  });
}

/** 작게 눌러 보낸 것이 풀면 커지는 경우도 막는다 */
function unpack(bytes: Buffer, encoding: string | undefined, max: number) {
  const options = {maxOutputLength: max};
  try {
    if (encoding === 'gzip') return zlib.gunzipSync(bytes, options);
    if (encoding === 'br') return zlib.brotliDecompressSync(bytes, options);
    if (encoding === 'deflate') return zlib.inflateSync(bytes, options);
  } catch (e) {
    throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? tooBig() : failed();
  }
  return bytes;
}

export async function download(address: string, limits: Limits): Promise<Reply & {url: string}> {
  // 넘겨진 것까지 모두 더해 이 시간 안에 끝나야 한다
  const late = AbortSignal.timeout(limits.seconds * 1000), signal = limits.signal ? AbortSignal.any([limits.signal, late]) : late;
  let next = address;
  for (let hop = 0; hop <= HOPS; hop++) {
    const url = URL.canParse(next) ? new URL(next) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw refused();
    let reply: Reply;
    try {
      reply = await network.open(url, limits, signal);
    } catch (e) {
      limits.signal?.throwIfAborted();
      if (e instanceof AppError) throw e;
      // 주소에 API 키가 들어 있을 수 있어 원래 오류는 남기지 않는다
      throw late.aborted ? new AppError('broken', '답이 너무 늦습니다', '잠시 뒤 다시 시도하거나 글을 직접 붙여넣어 주세요.') : failed();
    }
    if (reply.status < 300 || reply.status > 399 || !reply.location) return {...reply, url: url.href};
    if (!URL.canParse(reply.location, url)) throw failed();
    next = new URL(reply.location, url).href;
  }
  throw failed();
}

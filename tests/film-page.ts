import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import {chromium, type Page} from 'playwright-core';
import {build} from 'vite';
import {ff} from '../src/server/ffmpeg.ts';
import type {FilmProps} from '../src/video/Film.tsx';
import type {TextBox} from '../src/video/layout.ts';
import {listenAnywhere} from '../src/server/port.ts';

/** 틀(Film)만 여는 페이지. draw는 미리보기처럼 그려 글자의 자리를 재고, frames는 mp4를 뽑는 것과 같은 방식(web-renderer)으로 그린 그림을 돌려준다 */
const TYPES: Record<string, string> = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4'};
export type Film = {open(p: FilmProps): Promise<number[]>; draw(frame: number): Promise<TextBox[]>; frames(list: number[]): Promise<Buffer[]>; page: Page; close(): Promise<void>};

/** files는 /files/ 아래로 보일 폴더다 */
export async function filmPage(dir: string, {files = '', big = false}: {files?: string; big?: boolean} = {}): Promise<Film> {
  const out = path.resolve(dir, 'film'), wrong: string[] = [];
  await build({root: path.join(import.meta.dirname, 'film'), logLevel: 'error', configFile: false, plugins: [react()], build: {modulePreload: {polyfill: false}, outDir: out, emptyOutDir: true}});
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url!, 'http://x').pathname), file = url.startsWith('/files/') ? path.join(files, url.slice(7)) : path.join(out, url === '/' ? 'index.html' : url);
    const size = fs.statSync(file, {throwIfNoEntry: false})?.size, range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (size === undefined) return void res.writeHead(404).end();
    const from = range ? Number(range[1]) : 0, to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(range ? 206 : 200, {'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range && {'content-range': `bytes ${from}-${to}/${size}`})});
    fs.createReadStream(file, {start: from, end: to}).on('error', () => res.destroy()).pipe(res);
  });
  await listenAnywhere(server, '127.0.0.1');
  const browser = await chromium.launch({channel: 'msedge'}), page = await browser.newPage({viewport: big ? {width: 1920, height: 1920} : {width: 100, height: 100}});
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.evaluate('ready');
  const call = async <T>(name: string, given: unknown) => { const got = await page.evaluate(([n, x]) => (window as unknown as Record<string, (x: unknown) => unknown>)[n as string]!(x), [name, given]) as T; if (wrong.length) throw new Error(wrong.join('\n')); return got; };
  return {
    page, open: (p) => call('open', p), draw: (frame) => call('draw', frame),
    frames: async (list) => (await call<string[]>('frames', list)).map((x) => Buffer.from(x, 'base64')),
    close: async () => { await browser.close(); server.close(); },
  };
}

/** 자막 둘레에서 두 그림이 가장 비슷해지게 옮긴 거리(px)와, 그때 남는 밝기 차이(0~255). second는 영상에서 볼 초다 */
export async function offOf(dir: string, one: string, two: string, text: TextBox, {width, height}: {width: number; height: number}, second?: number) {
  const gray = async (file: string, seek: string[] = []) => { const out = path.join(dir, 'gray.raw'); await ff('ffmpeg', ['-y', '-v', 'error', ...seek, '-i', file, '-vf', `scale=${width}:${height},format=gray`, '-frames:v', '1', '-c:v', 'rawvideo', '-f', 'image2', out]); return fs.readFileSync(out); };
  const a = await gray(one), b = await gray(two, second === undefined ? [] : ['-ss', String(Math.max(0, second - 1 / 60))]), PAD = 40, FAR = 6;
  const left = Math.max(FAR, Math.floor(text.left - PAD)), top = Math.max(FAR, Math.floor(text.top - PAD)), right = Math.min(width - FAR, Math.ceil(text.right + PAD)), bottom = Math.min(height - FAR, Math.ceil(text.bottom + PAD)), all: {x: number; y: number; far: number}[] = [];
  for (let y = -FAR; y <= FAR; y++) for (let x = -FAR; x <= FAR; x++) {
    let sum = 0;
    for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) sum += Math.abs(a[j * width + i]! - b[(j + y) * width + i + x]!);
    all.push({x, y, far: sum / ((bottom - top) * (right - left))});
  }
  return all.sort((m, n) => m.far - n.far)[0]!;
}

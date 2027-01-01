import {bundle} from '@remotion/bundler';
import {makeCancelSignal, renderMedia, selectComposition} from '@remotion/renderer';
import fs from 'node:fs';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import type {FilmProps} from '../video/Film.tsx';
import {CAPTIONS_LOG, LAYOUT_LOG, type FrameLayout} from '../video/layout.ts';
import type {CaptionPart} from '../video/timeline.ts';
import {DATA, ROOT} from './files.ts';

const TYPES: Record<string, string> = {'.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.wav': 'audio/wav'};

/** 넘긴 파일만 이 PC 안에서 읽게 하는 주소. 합성하는 동안만 열고, 켤 때마다 바뀌는 암호를 주소에 넣어 다른 프로그램이나 페이지가 읽지 못하게 한다 */
async function serve(files: Map<string, string>) {
  const secret = randomBytes(24).toString('hex');
  const server = http.createServer((req, res) => {
    const [, key, id = ''] = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname).split('/'), file = key === secret ? files.get(id) : undefined;
    if (!file || !fs.statSync(file, {throwIfNoEntry: false})?.isFile()) return void res.writeHead(404).end();
    const size = fs.statSync(file).size, range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return void res.writeHead(416, {'content-range': `bytes */${size}`}).end();
    res.writeHead(range ? 206 : 200, {
      'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range, content-length', 'accept-ranges': 'bytes', 'content-length': end - start + 1,
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', ...(range && {'content-range': `bytes ${start}-${end}/${size}`}),
    });
    fs.createReadStream(file, {start, end}).on('error', () => res.destroy()).pipe(res);
  });
  await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  return {base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${secret}/`, close: () => server.close()};
}

/** 윈도가 3000번대를 통째로 예약해 두면 Remotion이 스스로 포트를 찾지 못한다. 빈 포트를 받아 넘긴다 */
const freePort = () => new Promise<number>((done, fail) => {
  const probe = http.createServer().once('error', fail).listen(0, () => {
    const {port} = probe.address() as AddressInfo;
    probe.close(() => done(port));
  });
});

/** propsOf에 파일 경로를 주소로 바꾸는 함수를 넘긴다 */
export async function renderFilm(propsOf: (link: (file: string) => string) => FilmProps, out: string, onProgress: (ratio: number) => void, signal?: AbortSignal) {
  const files = new Map<string, string>(), server = await serve(files);
  const {cancelSignal, cancel} = makeCancelSignal();
  signal?.addEventListener('abort', cancel, {once: true});
  let captions: CaptionPart[] = [];
  const link = (file: string) => { const id = `${files.size}${path.extname(file)}`; files.set(id, file); return server.base + id; };
  try {
    const serveUrl = await bundle({entryPoint: path.join(ROOT, 'src/video/index.ts'), outDir: path.join(DATA, 'bundle'), publicDir: null});
    const inputProps = propsOf(link), layout: FrameLayout[] = [];
    const composition = await selectComposition({serveUrl, id: 'film', inputProps, port: await freePort()});
    const part = out.replace(/\.mp4$/, '.part.mp4');
    await renderMedia({
      serveUrl, composition, inputProps, port: await freePort(), codec: 'h264', crf: 20, colorSpace: 'bt709', audioCodec: 'aac', concurrency: 1, chromiumOptions: {gl: process.platform === 'win32' ? 'angle' : 'swangle'}, outputLocation: part,
      cancelSignal, onBrowserLog: ({text}) => { if (text.startsWith(CAPTIONS_LOG)) captions = JSON.parse(text.slice(CAPTIONS_LOG.length)) as CaptionPart[]; if (text.startsWith(LAYOUT_LOG)) layout.push(JSON.parse(text.slice(LAYOUT_LOG.length)) as FrameLayout); },
      onProgress: ({progress}) => onProgress(progress),
    });
    fs.renameSync(part, out);
    return {layout: layout.sort((a, b) => a.frame - b.frame), captions};
  } finally {
    signal?.removeEventListener('abort', cancel);
    server.close();
  }
}

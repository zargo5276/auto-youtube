import {renderMediaOnWeb} from '@remotion/web-renderer';
import {Film, type FilmProps} from '../video/Film.tsx';
import {loadFonts} from '../video/fonts.ts';
import {keepTime} from './clock.ts';
import {FPS, SIZE} from '../video/input.ts';

/** 영상을 뽑는 숨은 화면. 이 PC에서는 서버(film.ts)가 숨긴 Edge로, 서버 모드에서는 접속한 사람의 화면(draw.tsx)이 안에 넣어 열고 makePart를 부른다. 주소의 # 뒤가 이번 구간의 암호다 */
const at = `/api/render/${location.hash.slice(1)}`;
const put = (position: number, data: Uint8Array<ArrayBuffer>) => fetch(`${at}?at=${position}`, {method: 'PUT', headers: {'x-app': '1'}, body: data});
const failed = (status: number) => new Error(`결과를 저장하지 못했습니다 (${status})`);
const send = async (position: number, data: Uint8Array<ArrayBuffer>) => {
  const res = await put(position, data);
  if (!res.ok) throw failed(res.status);
};

/** 접속한 사람의 화면 안에서 그리는 때(draw.tsx). 인터넷으로 보내므로 작은 것은 모으고, 잠깐 끊기면 다시 보낸다 */
const INSIDE = window.parent !== window, BATCH = 2 * 1024 ** 2, PATIENCE = 60_000;
if (INSIDE) keepTime();
async function sendAgain(position: number, data: Uint8Array<ArrayBuffer>) {
  for (const end = Date.now() + PATIENCE; ;) {
    const res = await put(position, data).catch(() => null);
    if (res?.ok) return;
    if ((res && res.status < 500) || Date.now() > end) throw failed(res?.status ?? 0);
    await new Promise((done) => setTimeout(done, 2000));
  }
}
function gather() {
  let parts: Uint8Array<ArrayBuffer>[] = [], start = 0, size = 0;
  const flush = async () => {
    if (!size) return;
    const all = new Uint8Array(size);
    let to = 0;
    for (const p of parts) { all.set(p, to); to += p.length; }
    const from = start;
    parts = []; size = 0;
    for (let i = 0; i < all.length; i += BATCH) await sendAgain(from + i, all.subarray(i, i + BATCH));
  };
  return {
    flush,
    async write(position: number, data: Uint8Array<ArrayBuffer>) {
      if (size && position !== start + size) await flush();
      if (!size) start = position;
      // 받은 조각은 부품이 다시 쓸 수 있어 베껴 둔다
      parts.push(data.slice()); size += data.length;
      if (size >= BATCH) await flush();
    },
  };
}

async function makePart() {
  const {props, first, last} = await (await fetch(at)).json() as {props: FilmProps; first: number; last: number};
  const box = gather();
  await loadFonts(props.channel.caption.font.id);
  await renderMediaOnWeb({
    composition: {id: 'film', component: Film, ...SIZE[props.orientation], fps: FPS, durationInFrames: props.timeline.frames, defaultProps: props}, inputProps: props, frameRange: [first, last],
    muted: true, container: 'mp4', videoCodec: 'h264', videoBitrate: 12_000_000, licenseKey: 'free-license', delayRenderTimeoutInMilliseconds: 60_000,
    outputWritable: new WritableStream({write: ({position, data}) => INSIDE ? box.write(position, data) : send(position, data), close: () => box.flush()}),
    onProgress: ({encodedFrames}) => window.onFrame(encodedFrames),
  });
  await box.flush();
}

declare global {
  interface Window {
    makePart: () => Promise<void>;
    /** 뽑은 장 수를 서버에 알린다 */
    onFrame: (frames: number) => void;
  }
}
window.makePart = makePart;

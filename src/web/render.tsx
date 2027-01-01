import {renderMediaOnWeb} from '@remotion/web-renderer';
import {Film, type FilmProps} from '../video/Film.tsx';
import {loadFonts} from '../video/fonts.ts';
import {FPS, SIZE} from '../video/input.ts';

/** 영상을 뽑는 숨은 화면. 서버(film.ts)가 숨긴 Edge로 열고 makePart를 부른다. 주소의 # 뒤가 이번 구간의 암호다 */
const at = `/api/render/${location.hash.slice(1)}`;
const send = async (position: number, data: Uint8Array<ArrayBuffer>) => {
  const res = await fetch(`${at}?at=${position}`, {method: 'PUT', headers: {'x-app': '1'}, body: data});
  if (!res.ok) throw new Error(`결과를 저장하지 못했습니다 (${res.status})`);
};

async function makePart() {
  const {props, first, last} = await (await fetch(at)).json() as {props: FilmProps; first: number; last: number};
  await loadFonts(props.channel.caption.font.id);
  await renderMediaOnWeb({
    composition: {id: 'film', component: Film, ...SIZE[props.orientation], fps: FPS, durationInFrames: props.timeline.frames, defaultProps: props}, inputProps: props, frameRange: [first, last],
    muted: true, container: 'mp4', videoCodec: 'h264', videoBitrate: 12_000_000, licenseKey: 'free-license', delayRenderTimeoutInMilliseconds: 60_000,
    outputWritable: new WritableStream({write: ({position, data}) => send(position, data)}),
    onProgress: ({encodedFrames}) => window.onFrame(encodedFrames),
  });
}

declare global {
  interface Window {
    makePart: () => Promise<void>;
    /** 뽑은 장 수를 서버에 알린다 */
    onFrame: (frames: number) => void;
  }
}
window.makePart = makePart;

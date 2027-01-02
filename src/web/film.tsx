import {Player, Thumbnail} from '@remotion/player';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {Look} from '../schema.ts';
import {turnsOf, resolve} from '../look.ts';
import {Film, type FilmProps} from '../video/Film.tsx';
import {FPS, SIZE, type Asset, type Orientation} from '../video/input.ts';
import {channelOf, FONTS} from '../video/template.ts';
import {buildTimeline, timesOf, type RowIn} from '../video/timeline.ts';
import clip from './sample/clip-launch.mp4';
import launch from './sample/launch.jpg';
import food from './sample/s65-10971.jpg';
import suit from './sample/s65-23485.jpg';
import {cx, ui} from './ui.tsx';

type Font = Look['caption']['font'];

/** 영상의 틀(Film)을 화면 안에서 그대로 그린다. 완성 영상과 같은 코드다 */

const BASE = ['600 10px Pretendard', '700 10px Pretendard'], ready = new Set<Font>();
/** 덮는 그림(ui.first)이 먼저 오게 한다. 큰 글꼴과 함께 받으면 느린 인터넷에서 몇 초 늦게 보인다. 오래 기다리지는 않는다 */
const covered = () => Promise.race([Promise.all([...document.querySelectorAll<HTMLImageElement>(`img.${ui.first}`)].map((x) => x.decode().catch(() => {}))), new Promise((done) => setTimeout(done, 2500))]);
/** 자막은 글꼴로 폭을 재서 줄을 나눈다. 글꼴을 읽기 전에 그리면 줄이 다르게 나뉜다 */
export function useFonts(font: Font = 'pretendard', /** 아직 쓰지 않는다. 글꼴 셋이 2MB가 넘어 쓸 때 받는다 */ later = false) {
  const [, redraw] = useState(0), {weight, family} = FONTS[font];
  useEffect(() => {
    if (!later && !ready.has(font)) void covered().then(() => Promise.all([...BASE, `${weight} 10px "${family}"`].map((f) => document.fonts.load(f, '가a')))).then(() => { ready.add(font); redraw((n) => n + 1); });
  }, [font, later]);
  return ready.has(font);
}

/* ───────── 예시 영상: 사진, 영상 클립, 사진 ───────── */

const PICTURES = {width: 987, height: 1280};
const ASSETS: Record<string, Asset> = {
  suit: {kind: 'photo', credit: 'NASA S65-23485', src: suit, ...PICTURES},
  launch: {kind: 'clip', credit: 'NASA HD 049', src: clip, width: 800, height: 600, seconds: 4.2},
  still: {kind: 'photo', credit: 'NASA HD 049', src: launch, width: 800, height: 600},
  food: {kind: 'photo', credit: 'NASA S65-10971', src: food, width: 1034, height: 1280},
};
const LINES = [{id: '01', text: '그런데 우주복 주머니에 샌드위치를 하나 더 챙겼죠.', pick: 'suit', focus: [0.36, 0.3]}, {id: '02', text: '로켓은 그 빵까지 싣고 떠올랐습니다.', pick: 'launch', focus: null}, {id: '03', text: '동료 그리섬이 이런 우주 음식에 질려 있었거든요.', pick: 'food', focus: [0.45, 0.36]}] as const;
const {lines, total} = timesOf(LINES.map((l) => ({...l, seconds: 3, gap: 0.2})));
/** 두 번째 문장부터 다른 구간이다. 구간이 바뀔 때의 전환이 보인다 */
const TURNS = turnsOf(LINES.map((l, i) => ({id: l.id, section_id: i ? 'b' : 'a'})));
const sampleOf = (look: Look) => buildTimeline(lines, total, resolve(LINES.map(({id, text, pick, focus}): RowIn => (
  {id: `${id}a`, line_id: id, text, pick, look: null, motion: null, transition: null, shift: 0, start: 0.3, focus: focus && [...focus], insert: null, caption: {text: null, split: null, breaks: [null, null]}}
)), look, TURNS));
/** 예시에서 장면이 시작하는 장 */
const SAMPLE_AT = lines.map((l) => Math.round(l.start * FPS));

/** 로고와 자막 배경 이미지의 주소. at은 이미지가 있는 곳이다 */
export const imagesOf = ({logo, caption: {back}}: Look, at: string) => ({logo: logo.kind === 'image' && logo.file ? at + logo.file : null, back: back.kind === 'image' && back.file ? at + back.file : null});
export const videoImages = (project: string) => `/api/media/${project}/image/`, templateImages = (template: string) => `/api/templates/${template}/image/`;
export const film = {component: Film, fps: FPS, compositionWidth: 0, compositionHeight: 0};
export const sizeOf = (orientation: Orientation) => ({compositionWidth: SIZE[orientation].width, compositionHeight: SIZE[orientation].height});

type SampleProps = {look: Look; /** 이미지가 있는 곳 */ images: string; orientation: Orientation};
const sampleProps = ({look, images, orientation}: SampleProps, timeline: FilmProps['timeline']): FilmProps => ({channel: channelOf(look, orientation), orientation, timeline, assets: ASSETS, maps: {}, narration: [], ...imagesOf(look, images)});

/** 템플릿의 모양으로 움직이는 예시 영상 */
export function SamplePlayer({look, images, orientation}: SampleProps) {
  const fonts = useFonts(look.caption.font), props = useMemo(() => sampleProps({look, images, orientation}, sampleOf(look)), [look, images, orientation]);
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const [box, came] = useCame(fonts);
  return <div ref={box} className={ui.hold}>{fonts && <Player {...film} {...sizeOf(orientation)} inputProps={props} durationInFrames={props.timeline.frames} initialFrame={SAMPLE_AT[1]! + 60} autoPlay={!still} loop initiallyMuted acknowledgeRemotionLicense style={{width: '100%', height: '100%'}} />}{!came && <img className={ui.first} src={launch} alt="" />}</div>;
}
/** 재생기 안의 그림이 처음 나왔는가. 그때까지 같은 장면의 작은 그림을 위에 덮어 검은 화면이 보이지 않게 한다. on은 재생기를 그렸는가 */
export function useCame(on: unknown) {
  const ref = useRef<HTMLDivElement>(null), [came, setCame] = useState(false);
  useEffect(() => {
    if (!on || came) return;
    // 받지 못하는 그림이 있어도 덮은 그림이 남지 않는다
    let until = Infinity;
    const look = setInterval(() => {
      const box = ref.current;
      // 작은 미리보기를 닫아 둔 것처럼 재생기를 아직 놓지 않은 화면도 있다
      if (!box) return;
      until = Math.min(until, Date.now() + 15_000);
      const all = [...box.querySelectorAll<HTMLImageElement | HTMLVideoElement>('.__remotion-player img, .__remotion-player video')];
      if (Date.now() > until || (box.querySelector('.__remotion-player') && all.every((x) => ('readyState' in x ? x.readyState >= 2 : x.complete)))) setCame(true);
    }, 50);
    return () => clearInterval(look);
  }, [on, came]);
  return [ref, came] as const;
}

/** 멈춘 한 장. 템플릿의 모양만 보인다 */
export function Sample({look, images, orientation = 'landscape', caption, className}: Omit<SampleProps, 'orientation'> & {orientation?: Orientation; caption: string; className?: string}) {
  const props = useMemo(() => sampleProps({look, images, orientation}, buildTimeline([{id: '01', text: caption, start: 0, seconds: 3}], 3, [{id: '01a', line_id: '01', text: caption, pick: 'still', look: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}}])), [look, images, orientation, caption]);
  return <Shot props={props} frame={45} className={className} under={launch} />;
}

/** 영상의 한 장을 작게 그린다. 여럿을 늘어놓아도 가볍게, 화면 가까이 왔을 때만 그린다 */
export function Shot({props, frame, className, under}: {props: FilmProps; frame: number; className?: string; /** 그리기 전에 먼저 보일 그림. 다 그리면 그 아래에 가려진다 */ under?: string}) {
  const fonts = useFonts(props.channel.caption.font.id), box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false);
  useEffect(() => {
    const eye = new IntersectionObserver(([e]) => setNear(e!.isIntersecting), {rootMargin: '300px'});
    eye.observe(box.current!);
    return () => eye.disconnect();
  }, []);
  return (
    <div ref={box} data-film aria-hidden="true" className={cx(ui.sample, props.orientation === 'portrait' && ui.tall, className)}>
      {under && <img className={ui.first} src={under} alt="" />}
      {fonts && near && <Thumbnail {...film} {...sizeOf(props.orientation)} inputProps={props} durationInFrames={Math.max(1, props.timeline.frames)} frameToDisplay={Math.min(props.timeline.frames - 1, frame)} style={{width: '100%', height: '100%', position: 'relative'}} />}
    </div>
  );
}

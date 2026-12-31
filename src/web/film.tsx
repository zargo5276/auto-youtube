import {Player, Thumbnail, type PlayerRef} from '@remotion/player';
import {useEffect, useMemo, useState, type RefObject} from 'react';
import type {Template} from '../schema.ts';
import {Film, type FilmProps} from '../video/Film.tsx';
import {FPS, SIZE, type Asset, type Orientation} from '../video/input.ts';
import {channelOf} from '../video/template.ts';
import {buildTimeline, timesOf, type SceneIn} from '../video/timeline.ts';
import clip from './sample/clip-launch.mp4';
import launch from './sample/launch.jpg';
import food from './sample/s65-10971.jpg';
import suit from './sample/s65-23485.jpg';
import {cx, ui} from './ui.tsx';

/** 영상의 틀(Film)을 화면 안에서 그대로 그린다. 완성 영상과 같은 코드다 */

const FONTS = ['600 10px Pretendard', '700 10px Pretendard', '700 10px "Noto Serif KR"'];
let ready = false;
/** 자막은 글꼴로 폭을 재서 줄을 나눈다. 글꼴을 읽기 전에 그리면 줄이 다르게 나뉜다 */
export function useFonts() {
  const [loaded, setLoaded] = useState(ready);
  useEffect(() => {
    if (!ready) void Promise.all(FONTS.map((f) => document.fonts.load(f, '가a'))).then(() => { ready = true; setLoaded(true); });
  }, []);
  return loaded;
}

/* ───────── 예시 영상: 사진, 영상 클립, 사진 ───────── */

const PICTURES = {width: 987, height: 1280};
const ASSETS: Record<string, Asset> = {
  suit: {kind: 'photo', credit: 'NASA S65-23485', src: suit, ...PICTURES},
  launch: {kind: 'clip', credit: 'NASA HD 049', src: clip, width: 800, height: 600, seconds: 4.2},
  still: {kind: 'photo', credit: 'NASA HD 049', src: launch, width: 800, height: 600},
  food: {kind: 'photo', credit: 'NASA S65-10971', src: food, width: 1034, height: 1280},
};
const LINES = [{id: '01', text: '그런데 우주복 주머니에 샌드위치를 하나 더 챙겼죠.', pick: 'suit', motion: 'in', focus: [0.36, 0.3]}, {id: '02', text: '로켓은 그 빵까지 싣고 떠올랐습니다.', pick: 'launch', motion: 'none', focus: null}, {id: '03', text: '동료 그리섬이 이런 우주 음식에 질려 있었거든요.', pick: 'food', motion: 'pan', focus: [0.45, 0.36]}] as const;
const {lines, total} = timesOf(LINES.map((l) => ({...l, seconds: 3, gap: 0.2})));
const sampleOf = ({transition}: Pick<Template, 'transition'>) => buildTimeline(lines, total, LINES.map(({id, text, pick, motion, focus}): SceneIn => (
  {id: `${id}a`, line_id: id, text, pick, motion, transition, shift: 0, start: 0.3, focus: focus && [...focus], insert: null, caption: {text: null, split: null, breaks: [null, null]}}
)));
/** 예시에서 장면이 시작하는 장 */
export const SAMPLE_AT = lines.map((l) => Math.round(l.start * FPS));

export const logoOf = ({logo}: Template, project?: string) => (logo.kind === 'image' && logo.file ? `/api/template/logo/${logo.file}${project ? `?p=${project}` : ''}` : null);
export const film = {component: Film, fps: FPS, compositionWidth: 0, compositionHeight: 0};
export const sizeOf = (orientation: Orientation) => ({compositionWidth: SIZE[orientation].width, compositionHeight: SIZE[orientation].height});

/** 템플릿을 바꾸면 바로 바뀌는 예시 영상 */
export function SamplePlayer({template, orientation, player}: {template: Template; orientation: Orientation; player: RefObject<PlayerRef | null>}) {
  const fonts = useFonts(), timeline = useMemo(() => sampleOf(template), [template.transition.kind, template.transition.seconds]);
  const props = useMemo((): FilmProps => ({channel: channelOf(template, orientation), orientation, timeline, assets: ASSETS, maps: {}, narration: [], logo: logoOf(template)}), [template, orientation, timeline]);
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  if (!fonts) return null;
  return <Player ref={player} {...film} {...sizeOf(orientation)} inputProps={props} durationInFrames={timeline.frames} initialFrame={SAMPLE_AT[1]! + 60} autoPlay={!still} loop initiallyMuted acknowledgeRemotionLicense style={{width: '100%', height: '100%'}} />;
}

/** 멈춘 한 장. 템플릿의 모양만 보인다 */
export function Sample({template, orientation = 'landscape', picture = 'still', caption, project, className}: {template: Template; orientation?: Orientation; picture?: 'still' | 'suit'; caption: string; project?: string; className?: string}) {
  const fonts = useFonts();
  const props = useMemo((): FilmProps => {
    const timeline = buildTimeline([{id: '01', text: caption, start: 0, seconds: 3}], 3, [{id: '01a', line_id: '01', text: caption, pick: picture, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: picture === 'suit' ? [0.36, 0.3] : null, insert: null, caption: {text: null, split: null, breaks: [null, null]}}]);
    return {channel: channelOf(template, orientation), orientation, timeline, assets: ASSETS, maps: {}, narration: [], logo: logoOf(template, project)};
  }, [template, orientation, picture, caption, project]);
  return (
    <div data-film aria-hidden="true" className={cx(ui.sample, orientation === 'portrait' && ui.tall, className)}>
      {fonts && <Thumbnail {...film} {...sizeOf(orientation)} inputProps={props} durationInFrames={90} frameToDisplay={45} style={{width: '100%', height: '100%'}} />}
    </div>
  );
}

import {Audio} from '@remotion/media';
import {useMemo, type CSSProperties, type ReactNode} from 'react';
import {AbsoluteFill, Easing, Img, interpolate, Sequence, useCurrentFrame, useRemotionEnvironment} from 'remotion';
import {FPS, shownCredit, SIZE, type Asset, type MapShape, type Orientation} from './input.ts';
import {framesToCheck} from './layout.ts';
import {LayoutProbe} from './LayoutProbe.tsx';
import {measureWith} from './measure.ts';
import {noise} from './noise.ts';
import {Picture} from './Picture.tsx';
import {LINE, type Channel, type Spot} from './template.ts';
import {captionsOf, runsOf, type Scene, type Timeline} from './timeline.ts';

export type FilmProps = {
  channel: Channel;
  orientation: Orientation;
  timeline: Timeline;
  /** 자료 번호마다 그릴 것 */
  assets: Record<string, Asset>;
  maps: Record<string, MapShape>;
  /** 음성 파일과 시작하는 장. 미리보기는 문장마다 하나씩, 완성본은 섞은 것 하나다 */
  narration: {src: string; from: number}[];
  /** 로고 이미지의 주소 */
  logo: string | null;
};

/** 글자 둘레의 윤곽선. 획을 먼저 그려 글자 안쪽을 덮지 않게 한다 */
const outlined = (size: number, color: string | null): CSSProperties => (color ? {WebkitTextStroke: `${size * 0.17}px ${color}`, paintOrder: 'stroke fill', strokeLinejoin: 'round'} : {});
/** 줄 높이가 글자 크기의 1.2배일 때 첫 줄 맨 위에서 밑선까지 */
const RISE = 0.956;
const spotStyle = (s: Spot, screen: {width: number; height: number}): CSSProperties => ({
  position: 'absolute', width: s.width, fontSize: s.size, lineHeight: 1.2, textAlign: s.align, ...(s.align === 'left' ? {left: s.x} : {right: screen.width - s.x}),
  ...(s.up ? {bottom: screen.height - s.baseline - s.size * (1.2 - RISE)} : {top: s.baseline - s.size * RISE}),
  // 긴 출처는 정한 줄까지만 보인다. 전체 출처는 완성 화면의 목록에 있다
  display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: s.lines, clipPath: `inset(-${s.size * 0.2}px -${s.size * 0.2}px 0)`, overflowWrap: 'anywhere',
});

const Grain = () => {
  const step = Math.floor((useCurrentFrame() / FPS) * 12) * 106;
  return <AbsoluteFill style={{backgroundImage: `url(${noise()})`, backgroundSize: '512px', backgroundPosition: `${step % 512}px ${(step * 3) % 512}px`, mixBlendMode: 'overlay', opacity: 0.1}} />;
};

/** 앞 장면 위로 나타난다. 디졸브는 겹치고, 검은 화면은 절반에 어두워지고 절반에 밝아진다 */
const Entrance = ({enter, children}: {enter: Scene['enter']; children: ReactNode}) => {
  const frame = useCurrentFrame();
  if (!enter || frame >= enter.frames) return <AbsoluteFill>{children}</AbsoluteFill>;
  if (enter.kind === 'dis') return <AbsoluteFill style={{opacity: interpolate(frame, [0, enter.frames], [0, 1], {easing: Easing.bezier(0.2, 0, 0.38, 0.9)})}}>{children}</AbsoluteFill>;
  const half = enter.frames / 2;
  return <><AbsoluteFill style={{opacity: frame < half ? 0 : 1}}>{children}</AbsoluteFill><AbsoluteFill style={{background: '#000000', opacity: 1 - Math.abs(frame - half) / half}} /></>;
};

export const Film = ({channel, orientation, timeline, assets, maps, narration, logo}: FilmProps) => {
  const {picture: box, caption, credit, font, ink, muted, outline} = channel, screen = SIZE[orientation], portrait = orientation === 'portrait', {isRendering} = useRemotionEnvironment();
  const captions = useMemo(() => captionsOf(timeline, caption, measureWith(font.family, font.weight)), [timeline, caption, font]);
  const checked = useMemo(() => new Set(framesToCheck(timeline, captions)), [timeline, captions]);
  const runs = useMemo(() => runsOf(timeline.scenes), [timeline]);
  /** 장면의 자료. 잠깐 넣은 것은 그 시점부터 장면 끝까지 보인다 */
  const shown = ({pick, insert, frames, tail}: Scene) => {
    const at = insert ? Math.round(insert.at * FPS) : frames;
    return insert && at > 0 && at < frames ? [{media: pick, from: 0, frames: at, tail: 0}, {media: insert.media, from: at, frames: frames - at, tail}] : [{media: pick, from: 0, frames, tail}];
  };
  const place: CSSProperties = caption.from === 'top' ? {top: caption.at} : caption.from === 'bottom' ? {bottom: screen.height - caption.at} : {top: caption.at, transform: 'translateY(-50%)'};
  return (
    <AbsoluteFill style={{background: channel.background, fontFamily: 'Pretendard', wordBreak: 'keep-all'}}>
      <div style={{position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height, overflow: 'hidden', isolation: 'isolate'}}>
        {runs.map((s) => (
          <Sequence key={s.id} from={s.from} durationInFrames={s.frames + s.tail} premountFor={FPS}>
            <Entrance enter={s.enter}>
              {shown(s).map((x) => (
                <Sequence key={x.from} from={x.from} durationInFrames={x.frames + x.tail}>
                  <Picture scene={x.from ? {motion: 'none', start: 0, focus: null} : s} asset={x.media ? assets[x.media] ?? null : null} frames={x.frames} box={box} channel={channel} portrait={portrait} shape={x.media ? maps[x.media] : undefined} />
                </Sequence>
              ))}
            </Entrance>
          </Sequence>
        ))}
        {channel.grain && <Grain />}
      </div>
      {credit && runs.flatMap((s) => shown(s).map((x) => {
        const text = x.media && shownCredit(assets[x.media]?.credit ?? '', credit.lines);
        return text ? (
          <Sequence key={`${s.id}-${x.from}`} from={s.from + x.from} durationInFrames={x.frames} layout="none">
            <div data-text="credit" style={{...spotStyle(credit, screen), fontWeight: 600, color: muted, ...outlined(credit.size, outline)}}>{text}</div>
          </Sequence>
        ) : null;
      }))}
      {channel.logo && ('spot' in channel.logo
        ? <div data-text="logo" style={{...spotStyle(channel.logo.spot, screen), fontWeight: 700, color: ink, ...outlined(channel.logo.spot.size, outline)}}>{channel.logo.text}</div>
        : logo && <Img src={logo} style={{position: 'absolute', left: channel.logo.box.x, top: channel.logo.box.y, width: channel.logo.box.width, height: channel.logo.box.height, opacity: channel.logo.opacity}} />)}
      {captions.map((c) => (
        <Sequence key={c.id} from={c.from} durationInFrames={c.frames} layout="none">
          <div data-text="caption" style={{
            position: 'absolute', ...(caption.align === 'center' ? {left: caption.x - caption.width / 2} : {left: caption.x}), width: caption.width, ...place, textAlign: caption.align, whiteSpace: 'nowrap',
            fontFamily: `"${font.family}"`, fontSize: caption.size, fontWeight: font.weight, lineHeight: LINE, color: ink, ...outlined(caption.size, outline),
          }}>{c.lines.map((line, i) => <div key={i}>{line}</div>)}</div>
        </Sequence>
      ))}
      {narration.map((n, i) => <Sequence key={`${n.from} ${n.src}`} from={n.from} durationInFrames={(narration[i + 1]?.from ?? timeline.frames) - n.from} premountFor={FPS}><Audio src={n.src} /></Sequence>)}
      {isRendering && <LayoutProbe frames={checked} captions={captions} />}
    </AbsoluteFill>
  );
};

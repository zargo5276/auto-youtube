import {Audio} from '@remotion/media';
import {useMemo, type CSSProperties, type ReactNode} from 'react';
import {AbsoluteFill, Easing, Img, interpolate, Sequence, useCurrentFrame, useRemotionEnvironment} from 'remotion';
import {FPS, isTold, shownCredit, SIZE, type Asset, type MapShape, type Orientation} from './input.ts';
import {framesToCheck} from './layout.ts';
import {LayoutProbe} from './LayoutProbe.tsx';
import {noise} from './noise.ts';
import {Picture} from './Picture.tsx';
import {piecesOf} from './mark.ts';
import {boxOf, graphicOf, measureOf, partsOf} from './overlap.ts';
import {alignOf, LINE, OUTLINE, ratioOf, type Box, type Channel, type Spot} from './template.ts';
import type {Piece} from './sound.ts';
import {captionsOf, runsOf, type CaptionPart, type Scene, type Timeline} from './timeline.ts';

export type FilmProps = {
  channel: Channel;
  orientation: Orientation;
  timeline: Timeline;
  /** 자료 번호마다 그릴 것 */
  assets: Record<string, Asset>;
  maps: Record<string, MapShape>;
  /** 음성 파일과 시작하는 장. 미리보기는 문장마다 하나씩, 완성본은 섞은 것 하나다 */
  narration: {src: string; from: number}[];
  /** 음악과 효과음. 미리보기에만 있고, 완성본은 섞은 음성에 이미 들어 있다 */
  sounds?: (Piece & {src: string})[];
  /** 로고 이미지와 자막 배경 이미지의 주소 */
  logo: string | null; back: string | null;
};

/** 글자 둘레의 윤곽선. 획을 먼저 그려 글자 안쪽을 덮지 않게 한다 */
const outlined = (width: number, color: string | null): CSSProperties => (color ? {WebkitTextStroke: `${width}px ${color}`, paintOrder: 'stroke fill', strokeLinejoin: 'round'} : {});
/** 줄 높이가 글자 크기의 1.2배일 때 첫 줄 맨 위에서 밑선까지 */
const RISE = 0.956;
const spotStyle = (s: Spot, screen: {width: number; height: number}): CSSProperties => ({
  position: 'absolute', width: s.width, fontSize: s.size, lineHeight: 1.2, textAlign: s.align, ...(s.align === 'left' ? {left: s.x} : {right: screen.width - s.x}),
  top: s.baseline - s.size * RISE,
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

/** 자막 뒤의 띠, 상자, 선, 이미지. border-image는 mp4를 뽑는 방식이 그리지 못해 왼쪽, 가운데, 오른쪽 조각을 배경 이미지로 나눠 그린다 */
const Back = ({box: b, channel: {caption: {back, size}}, wide, src}: {box: Box; channel: Channel; /** 화면의 폭 */ wide: number; src: string | null}) => {
  const at = (x: number, y: number, width: number, height: number, more: CSSProperties) => <div data-back style={{position: 'absolute', left: x, top: y, width, height, ...more}} />;
  switch (back.kind) {
    case 'band': return at(0, b.y, wide, b.height, {background: back.color, opacity: back.opacity});
    case 'box': return at(b.x, b.y, b.width, b.height, {background: back.color, opacity: back.opacity, borderRadius: Math.min(back.round!, b.height / 2)});
    case 'line': return back.side === 'left' ? at(b.x, b.y + size * 0.12, back.thick!, b.height - size * 0.24, {background: back.line}) : at(b.x, b.y + b.height - back.thick!, b.width, back.thick!, {background: back.line});
    case 'image': {
      if (!src) return null;
      const [x, y, width, height] = [b.x, b.y, b.width, b.height].map(Math.round) as [number, number, number, number], image = {backgroundImage: `url(${src})`, backgroundRepeat: 'no-repeat'};
      if (back.fit === 'stretch') return at(x, y, width, height, {...image, backgroundSize: `${width}px ${height}px`});
      // 양 끝은 높이의 0.7배만큼 원래 비율로 두고 가운데만 늘린다
      const full = height * ratioOf(back.file!), end = Math.round(Math.min(height * 0.7, width / 2, full / 2)), middle = width - end * 2, stretch = middle / Math.max(1, full - end * 2);
      return <>
        {at(x, y, end, height, {...image, backgroundSize: `${full}px ${height}px`, backgroundPosition: '0px 0px'})}
        {middle > 0 && at(x + end, y, middle, height, {...image, backgroundSize: `${full * stretch}px ${height}px`, backgroundPosition: `${-end * stretch}px 0px`})}
        {at(x + width - end, y, end, height, {...image, backgroundSize: `${full}px ${height}px`, backgroundPosition: `${end - full}px 0px`})}
      </>;
    }
    default: return null;
  }
};

/** 자막 하나. 글을 넓은 칸에 두고 정렬하므로 잰 폭과 그린 폭이 조금 달라도 자리가 어긋나지 않는다 */
const Caption = ({part, look, channel, orientation, back}: {part: CaptionPart; look: Scene['look']; channel: Channel; orientation: Orientation; back: string | null}) => {
  const {caption: c} = channel, spot = look?.place[orientation] ?? c.place, align = alignOf(spot), box = boxOf(channel, spot, part), wide = box.width - c.pad.left - c.pad.right;
  const from = box.x + c.pad.left, left = align === 'left' ? from : align === 'right' ? from + wide - c.width : from + wide / 2 - c.width / 2, unit = c.size / 62;
  return (
    <>
      <Back box={box} channel={channel} wide={SIZE[orientation].width} src={back} />
      <div data-text="caption" style={{
        position: 'absolute', left: Math.round(left * 100) / 100, top: box.y + c.pad.top, width: c.width, textAlign: align, whiteSpace: 'nowrap', fontFamily: `"${c.font.family}", Pretendard`, fontSize: c.size, fontWeight: c.font.weight, lineHeight: LINE, color: c.color,
        ...outlined(c.outline?.width ?? 0, c.outline?.color ?? null), ...(c.shadow && {textShadow: `0px ${3 * unit}px ${8 * unit}px rgba(0,0,0,.85), 0px 0px ${22 * unit}px rgba(0,0,0,.6)`}),
      }}>{part.lines.map((line, i) => <div key={i}>{piecesOf(line, c.mark.numbers, look?.marks ?? []).map((p, n) => (p.on ? <span key={n} style={{color: c.mark.color}}>{p.text}</span> : p.text))}</div>)}</div>
    </>
  );
};

export const Film = ({channel, orientation, timeline, assets, maps, narration, sounds, logo, back}: FilmProps) => {
  const {picture: box, caption, credit, ink, muted, outline} = channel, screen = SIZE[orientation], portrait = orientation === 'portrait', {isRendering} = useRemotionEnvironment();
  const captions = useMemo(() => captionsOf(timeline, caption, measureOf(caption)), [timeline, caption]);
  const checked = useMemo(() => new Set(framesToCheck(timeline, captions)), [timeline, captions]);
  const runs = useMemo(() => runsOf(timeline.scenes), [timeline]);
  /** 이어지는 장면마다 그릴 자료와, 그 위에 그릴 표시나 경로 */
  const shown = useMemo(() => new Map(runs.map((s) => [s.id, partsOf(s).map((x) => ({...x, graphic: graphicOf({channel, orientation, timeline, assets, maps}, captions, s, x)}))])), [channel, orientation, timeline, assets, maps, captions, runs]);
  const looks = new Map(timeline.scenes.map((s) => [s.id, s.look]));
  return (
    <AbsoluteFill style={{background: channel.background, fontFamily: 'Pretendard', wordBreak: 'keep-all'}}>
      <div style={{position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height, overflow: 'hidden', isolation: 'isolate'}}>
        {runs.map((s) => (
          <Sequence key={s.id} from={s.from} durationInFrames={s.frames + s.tail} premountFor={FPS}>
            <Entrance enter={s.enter}>
              {shown.get(s.id)!.map((x) => (
                <Sequence key={x.from} from={x.from} durationInFrames={x.frames + x.tail}>
                  <Picture scene={x.from ? {motion: 'none', start: 0, focus: null} : x.graphic.mark ? {...s, motion: 'none'} : s} graphic={x.graphic} asset={x.media ? assets[x.media] ?? null : null} frames={x.frames} box={box} channel={channel} portrait={portrait} shape={x.media ? maps[x.media] : undefined} />
                </Sequence>
              ))}
            </Entrance>
          </Sequence>
        ))}
        {channel.grain && <Grain />}
      </div>
      {runs.flatMap((s) => shown.get(s.id)!.map((x) => {
        const asset = x.media ? assets[x.media] : undefined, text = isTold(asset, credit.shown) && shownCredit(asset!.credit, credit.lines);
        return text ? (
          <Sequence key={`${s.id}-${x.from}`} from={s.from + x.from} durationInFrames={x.frames} layout="none">
            <div data-text="credit" style={{...spotStyle(credit, screen), fontWeight: 600, color: muted, ...outlined(credit.size * OUTLINE, outline)}}>{text}</div>
          </Sequence>
        ) : null;
      }))}
      {channel.logo && ('spot' in channel.logo
        ? <div data-text="logo" style={{...spotStyle(channel.logo.spot, screen), fontWeight: 700, color: ink, ...outlined(channel.logo.spot.size * OUTLINE, outline)}}>{channel.logo.text}</div>
        : logo && <Img src={logo} style={{position: 'absolute', left: channel.logo.box.x, top: channel.logo.box.y, width: channel.logo.box.width, height: channel.logo.box.height, opacity: channel.logo.opacity}} />)}
      {captions.map((c) => (looks.get(c.scene)?.hidden ? null : <Sequence key={c.id} from={c.from} durationInFrames={c.frames} layout="none"><Caption part={c} look={looks.get(c.scene) ?? null} {...{channel, orientation, back}} /></Sequence>))}
      {narration.map((n, i) => <Sequence key={`${n.from} ${n.src}`} from={n.from} durationInFrames={(narration[i + 1]?.from ?? timeline.frames) - n.from} premountFor={FPS}><Audio src={n.src} /></Sequence>)}
      {sounds?.map((s) => <Sequence key={`${s.key} ${s.src}`} from={s.from} durationInFrames={s.frames} premountFor={FPS}><Audio src={s.src} trimBefore={s.trim} volume={(f) => s.gain(Math.max(0, f))} /></Sequence>)}
      {isRendering && <LayoutProbe frames={checked} captions={captions} />}
    </AbsoluteFill>
  );
};

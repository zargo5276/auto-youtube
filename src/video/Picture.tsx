import {Video} from '@remotion/media';
import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, Easing, Freeze, Img, interpolate, useCurrentFrame} from 'remotion';
import {FPS, type Asset, type AssetOf, type MapShape} from './input.ts';
import {measureWith} from './measure.ts';
import type {Channel} from './template.ts';
import {fitClip, type Scene} from './timeline.ts';

type Size = {width: number; height: number};
type Props = {scene: Pick<Scene, 'motion' | 'start' | 'focus'>; asset: Asset | null; frames: number; box: Size; channel: Channel; portrait: boolean; shape: MapShape | undefined};

/** 원문이 적힌 종이의 색 */
const PAPER = {sheet: '#FFFFFF', ink: '#1B2233', muted: '#5F646E', point: '#C2541B', bar: '#7C869B', blank: '#4A5162'};
const enter = Easing.bezier(0, 0, 0.38, 0.9), move = Easing.bezier(0.2, 0, 0.38, 0.9);
const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
/** 장면이 시작한 뒤 at초부터 length초 동안 0에서 1로 */
const useStep = () => {
  const t = useCurrentFrame() / FPS;
  return (at: number, length: number, easing = enter) => interpolate(t, [at, at + length], [0, 1], {...clamp, easing});
};
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

export const Picture = (props: Props) => {
  const {asset, channel, box} = props;
  if (!asset) return <AbsoluteFill style={{background: PAPER.blank}} />;
  switch (asset.kind) {
    case 'map': return <MapScene {...props} asset={asset} />;
    case 'document': return <DocumentScene {...props} asset={asset} />;
    case 'number': return <NumberScene {...props} asset={asset} />;
    default: return (
      <>
        <Graded grade={channel.grade}><Cover {...props} asset={asset} /></Graded>
        {channel.shade && <div style={{position: 'absolute', ...box, background: channel.shade}} />}
      </>
    );
  }
};

/** 출처가 다른 자료를 같은 색으로 묶는다. 지도, 숫자, 문서에는 입히지 않는다 */
const Graded = ({grade, children}: {grade: Channel['grade']; children: ReactNode}) => grade ? (
  <AbsoluteFill style={{isolation: 'isolate', overflow: 'hidden', background: '#000000'}}>
    <AbsoluteFill style={{filter: grade.filter}}>{children}</AbsoluteFill>
    <AbsoluteFill style={{background: grade.tint, mixBlendMode: 'multiply'}} />
  </AbsoluteFill>
) : <AbsoluteFill style={{overflow: 'hidden'}}>{children}</AbsoluteFill>;

/** 네모를 가득 채우되 focus가 눈길이 가는 자리에 오게 한다. 자막이 아래에 있으면 가운데보다 조금 위다 */
const Cover = ({scene, asset, frames, box, channel, portrait}: Props & {asset: AssetOf<'photo' | 'clip'>}) => {
  const p = Math.min(1, useCurrentFrame() / frames), {width: w, height: h} = asset, power = channel.motion, moving = asset.kind === 'clip' ? 'none' : scene.motion;
  const [fx, fy] = scene.focus ?? [0.5, 0.42], target = channel.layout === 'full' ? (portrait ? 0.38 : 0.45) : 0.5;
  const zoom = 1 + power * {none: 0, in: 0.06 * p, out: 0.06 * (1 - p), pan: 0.08}[moving], k = Math.max(box.width / w, box.height / h) * zoom;
  const x = fx + (moving === 'pan' ? mix(-0.05, 0.05, p) * power : 0);
  const at = (size: number, full: number, focus: number, target: number) => Math.min(0, Math.max(size - full * k, size * target - focus * full * k));
  const style: CSSProperties = {
    position: 'absolute', left: 0, top: 0, width: w, height: h, maxWidth: 'none', transformOrigin: '0 0', transform: `translate(${at(box.width, w, x, 0.5)}px, ${at(box.height, h, fy, target)}px) scale(${k})`,
  };
  return asset.kind === 'clip' ? <Clip asset={asset} start={scene.start} frames={frames} style={style} /> : <Img src={asset.src} style={style} />;
};

const Clip = ({asset, start, frames, style}: {asset: AssetOf<'clip'>; start: number; frames: number; style: CSSProperties}) => {
  const {rate, freeze} = fitClip(asset.seconds, start, frames / FPS);
  // 클립의 마지막 화면은 읽히지 않을 수 있어 두 장 앞에서 멈춘다. 전환으로 더 그려지는 동안에도 멈춰 있는다
  const last = Math.max(0, freeze > 0 ? frames - Math.ceil(freeze * FPS) - 2 : frames - 1);
  return <Freeze frame={last} active={(f) => f >= last}><Video src={asset.src} muted trimBefore={Math.round(start * FPS)} playbackRate={rate} style={style} /></Freeze>;
};

const MapScene = ({asset, box, portrait, channel, shape}: Props & {asset: AssetOf<'map'>}) => {
  const step = useStep(), near = step(0.5, 1.3, move), dot = step(1.2, 0.3), {sea, land, other, label, place} = channel.special;
  if (!shape) return <AbsoluteFill style={{background: sea}} />;
  const {region, point, from, to} = asset, squeeze = Math.cos((from[1] * Math.PI) / 180), full = channel.layout === 'full';
  // 처음에는 말하는 곳이 다 보이고, 지점이 있으면 그쪽으로 다가간다
  const start = Math.min((box.width * (portrait ? 0.8 : 0.56)) / (shape.span[0] * squeeze), (box.height * (portrait && full ? 0.36 : 0.66)) / shape.span[1]);
  const scale = start * mix(1, point ? 1.5 : 1.12, near), origin = {x: box.width * (point && !portrait ? 0.56 : 0.5), y: portrait && full ? 760 : box.height * (full ? 0.47 : 0.5)};
  const center = [mix(from[0], to[0], near), mix(from[1], to[1], near)] as const;
  const at = ([lon, lat]: readonly [number, number]) => [origin.x + (lon - center[0]) * scale * squeeze, origin.y - (lat - center[1]) * scale] as const;
  const halo = (size: number, color: string): CSSProperties => ({fontSize: size, lineHeight: 1.2, whiteSpace: 'nowrap', WebkitTextStroke: `${size * 0.14}px ${color}`, paintOrder: 'stroke fill', strokeLinejoin: 'round'});
  const [px, py] = point ? at(point.at) : [0, 0], [rx, ry] = at(region.at), size = portrait ? 64 : 60, wide = point ? measureWith('Pretendard', 700)(point.text) * size : 0, safeEnd = portrait ? 888 - channel.picture.x : box.width - 60;
  // 지점의 이름은 왼쪽에 적고, 왼쪽이 모자라면 오른쪽에 적는다
  const left = px - 36 - wide > 48 ? px - 36 - wide : Math.min(px + 36, safeEnd - wide);
  const labelWide = measureWith('Pretendard', 600)(region.text) * 40, labelAt = Math.min(Math.max(48, rx - labelWide / 2), safeEnd - labelWide);
  // 지점과 지역의 이름이 겹치면 지역의 이름을 아래로 내린다
  const crossing = point && labelAt < left + wide + 16 && labelAt + labelWide > left - 16 && Math.abs(ry - py) < 64, labelTop = (crossing ? py + 64 : ry) - 24;
  return (
    <AbsoluteFill style={{background: sea}}>
      <svg width={box.width} height={box.height} style={{position: 'absolute'}}>
        {[false, true].flatMap((on) => shape.shapes.filter((s) => s.on === on).map((s, i) => (
          <path key={`${on}${i}`} d={s.rings.map((ring) => `M${ring.map((p) => at(p).map((n) => n.toFixed(1)).join(' ')).join('L')}Z`).join('')} fill={on ? land : other} stroke={sea} strokeWidth={3} strokeLinejoin="round" />
        )))}
        {point && <circle cx={px} cy={py} r={mix(40, 17, dot)} fill={PAPER.point} stroke={PAPER.sheet} strokeWidth={5} opacity={dot} />}
      </svg>
      <div data-text="screen" style={{position: 'absolute', left: labelAt, top: labelTop, fontWeight: 600, color: label, ...halo(40, land)}}>{region.text}</div>
      {point && <div data-text="screen" style={{position: 'absolute', left, top: py - size * 0.6, fontWeight: 700, color: place, opacity: dot, ...halo(size, full ? sea : land)}}>{point.text}</div>}
    </AbsoluteFill>
  );
};

/** 우리말 원문은 고치지 않고 그대로 적는다. 칠할 대목은 말이 닿을 때 칠한다 */
const DocumentScene = ({asset, box, portrait, channel, frames}: Props & {asset: AssetOf<'document'>}) => {
  const step = useStep(), {before, highlight, after, original, heading} = asset, full = channel.layout === 'full', mark = step((frames / FPS) * 0.3, 0.6, move);
  const long = (before + highlight + after).length + (original?.length ?? 0) / 2, base = portrait ? 42 : Math.round(box.width / 36), size = Math.max(portrait ? 30 : 32, base * (long > 330 ? 0.72 : long > 210 ? 0.85 : 1));
  const paper: CSSProperties = portrait
    ? {left: 48, width: box.width - 48, top: full ? 470 : channel.layout === 'side' ? 292 : 34, padding: full ? '32px 192px 36px 28px' : '26px 192px 26px 28px'}
    : {left: box.width * 0.07, width: box.width * 0.86, top: box.height * (full ? 0.13 : 0.1), padding: `${box.height * 0.045}px ${box.width * 0.05}px ${box.height * 0.055}px`};
  return (
    <AbsoluteFill style={{background: channel.special.desk}}>
      <div style={{position: 'absolute', boxSizing: 'border-box', background: PAPER.sheet, color: PAPER.muted, fontSize: size, lineHeight: 1.5, transform: `translateY(${(1 - step(0, 0.35)) * 60}px)`, ...paper}}>
        <div data-text="screen" style={{fontSize: size * 0.8, fontWeight: 600}}>{heading}</div>
        <div data-text="screen" style={{marginTop: size * 0.3}}>
          {before}<span style={{fontWeight: 700, color: PAPER.ink, backgroundImage: `linear-gradient(${channel.accent}, ${channel.accent})`, backgroundRepeat: 'no-repeat', backgroundSize: `${mark * 100}% 100%`}}>{highlight}</span>{after}
        </div>
        {original && <div data-text="screen" style={{marginTop: size * 0.5, fontSize: size * 0.72}}><span style={{fontWeight: 600, color: PAPER.ink}}>우리말로 옮김</span> 원문: {original}</div>}
      </div>
    </AbsoluteFill>
  );
};

/** 숫자 하나를 크게. 화면에 다 들어가게 글자 크기를 줄인다 */
const NumberScene = ({asset, box, portrait, channel}: Props & {asset: AssetOf<'number'>}) => {
  const step = useStep(), {board, ink, hot} = channel.special, {layout} = channel, side = portrait ? 64 : layout === 'full' ? 110 : 76, width = (portrait ? 888 - channel.picture.x : box.width - side) - side;
  const base = portrait ? 230 : 270, size = Math.min(base, width / measureWith('Pretendard', 700)(asset.value)), middle = portrait ? {full: 720, side: 590, paper: 282}[layout] : box.height * 0.46;
  return (
    <AbsoluteFill style={{background: board, color: ink}}>
      <div style={{position: 'absolute', left: side, width, top: middle, transform: 'translateY(-50%)'}}>
        <div data-text="screen" style={{fontSize: portrait ? 46 : 50, fontWeight: 600, lineHeight: 1.3, opacity: step(0.05, 0.25)}}>{asset.label}</div>
        <div data-text="screen" style={{fontSize: size, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap', color: hot}}>{asset.value}</div>
        <div style={{height: 16, marginTop: 16, width: width * step(0.5, 0.8, move), background: PAPER.bar}} />
      </div>
    </AbsoluteFill>
  );
};

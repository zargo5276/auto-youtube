import {Video} from '@remotion/media';
import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, Easing, Freeze, Img, interpolate, useCurrentFrame} from 'remotion';
import {DIM, FPS, type Asset, type AssetOf, type MapShape} from './input.ts';
import {barsOf, mapLabels, numberOf, paperOf, type Graphic} from './overlap.ts';
import type {Channel} from './template.ts';
import {AHEAD, coverOf, DRAW, FOCUS, GO, NAME, STOP, strokesOf, type Label} from './graphic.ts';
import {fitClip, type Scene} from './timeline.ts';

type Size = {width: number; height: number};
type Props = {scene: Pick<Scene, 'motion' | 'start' | 'focus'>; asset: Asset | null; frames: number; box: Size; channel: Channel; portrait: boolean; shape: MapShape | undefined; graphic: Graphic};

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
    case 'route': return <RouteScene {...props} route={props.graphic.route} />;
    case 'map': return <MapScene {...props} asset={asset} />;
    case 'document': return <DocumentScene {...props} asset={asset} />;
    case 'number': return <NumberScene {...props} asset={asset} />;
    default: return (
      <>
        <Graded grade={channel.grade}><Cover {...props} asset={asset} /></Graded>
        <div style={{position: 'absolute', ...box, background: channel.shade}} />
        {props.graphic.mark && <PhotoMark mark={props.graphic.mark} box={box} channel={channel} />}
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

const Cover = ({scene, asset, frames, box, channel, portrait}: Props & {asset: AssetOf<'photo' | 'clip'>}) => {
  const p = Math.min(1, useCurrentFrame() / frames), {width: w, height: h} = asset, power = channel.motion, moving = asset.kind === 'clip' ? 'none' : scene.motion;
  const [fx, fy] = scene.focus ?? FOCUS, zoom = 1 + power * {none: 0, in: 0.06 * p, out: 0.06 * (1 - p), pan: 0.08, down: 0.08}[moving];
  const x = fx + (moving === 'pan' ? mix(-0.05, 0.05, p) * power : 0);
  const y = fy + (moving === 'down' ? mix(-0.05, 0.05, p) * power : 0);
  const {k, left, top} = coverOf(asset, box, portrait, [x, y], zoom);
  const style: CSSProperties = {
    position: 'absolute', left: 0, top: 0, width: w, height: h, maxWidth: 'none', transformOrigin: '0 0', transform: `translate(${left}px, ${top}px) scale(${k})`,
  };
  return asset.kind === 'clip' ? <Clip asset={asset} start={scene.start} frames={frames} style={style} /> : <Img src={asset.src} style={style} />;
};

const Clip = ({asset, start, frames, style}: {asset: AssetOf<'clip'>; start: number; frames: number; style: CSSProperties}) => {
  const {rate, freeze} = fitClip(asset.seconds, start, frames / FPS);
  // 클립의 마지막 화면은 읽히지 않을 수 있어 두 장 앞에서 멈춘다. 전환으로 더 그려지는 동안에도 멈춰 있는다
  const last = Math.max(0, freeze > 0 ? frames - Math.ceil(freeze * FPS) - 2 : frames - 1);
  return <Freeze frame={last} active={(f) => f >= last}><Video src={asset.src} muted trimBefore={Math.round(start * FPS)} playbackRate={rate} style={style} /></Freeze>;
};

/** 그려진 선. 짙은 바깥선을 먼저 그려 밝은 사진과 어두운 사진 어디서나 보이게 한다 */
const Stroke = ({d, width, color, drawn = 1}: {d: string; width: number; color: string; /** 그려진 정도(0~1) */ drawn?: number}) => drawn <= 0 ? null : (
  <>{([[EDGE, width * 2], [color, width]] as const).map(([stroke, w]) => <path key={stroke} d={d} fill="none" stroke={stroke} strokeWidth={w} {...(drawn < 1 && {pathLength: 1, strokeDasharray: `${drawn} 2`})} />)}</>
);
const EDGE = '#10131C';
const pathOf = (points: (readonly [number, number])[]) => `M${points.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}`;
const Name = ({label: {text, size, box}, color, edge = EDGE, weight = 700, opacity}: {label: Label; color: string; edge?: string; weight?: number; opacity: number}) => (
  <div data-text="screen" style={{position: 'absolute', left: box.x, top: box.y, width: box.width, textAlign: 'center', fontSize: size, fontWeight: weight, lineHeight: 1.2, whiteSpace: 'nowrap', color, opacity, WebkitTextStroke: `${size * 0.16}px ${edge}`, paintOrder: 'stroke fill', strokeLinejoin: 'round'}}>{text}</div>
);

/** 사진 위 표시. 색을 입힌 사진 밖에 그려 강조색이 그대로 보인다. 그려진 뒤에는 멈춰 있다 */
const PhotoMark = ({mark: {place: {kind, x, y, rx, ry, from, name}, when}, box, channel}: {mark: NonNullable<Graphic['mark']>; box: Size; channel: Channel}) => {
  const step = useStep(), line = when.still ? 1 : step(when.at, DRAW, move), text = when.still ? 1 : step(when.at + DRAW, NAME);
  const d = kind === 'ring' ? `M${x} ${y - ry}A${rx} ${ry} 0 0 1 ${x} ${y + ry}A${rx} ${ry} 0 0 1 ${x} ${y - ry}` : kind === 'underline' ? pathOf([[x - rx, y + ry], [x + rx, y + ry]]) : pathOf([[x, y], from!]);
  return (
    <>
      <svg width={box.width} height={box.height} style={{position: 'absolute', left: 0, top: 0}}>
        <Stroke d={d} width={kind === 'line' ? 6 : 8} color={channel.accent} drawn={line} />
        {kind === 'line' && line > 0 && <circle cx={x} cy={y} r={10} fill={channel.accent} stroke={EDGE} strokeWidth={4} />}
      </svg>
      {name && <Name label={name} color={channel.ink} opacity={text} />}
    </>
  );
};

/** 한 곳에서 다른 곳까지. 지도는 처음부터 모든 지점이 보이게 맞춰져 있고 움직이지 않는다 */
const RouteScene = ({box, channel, shape, route}: Props & {route: Graphic['route']}) => {
  const step = useStep(), {sea, land, other, place: ink} = channel.special;
  if (!shape || !route) return <AbsoluteFill style={{background: sea}} />;
  const {place: {at, stops, note, length}, when} = route, seen = (from: number) => (when.still ? 1 : step(from, STOP)), go = when.still ? 1 : step(when.line, GO, move), last = stops.length - 1;
  const shown = stops.map(({part}, i) => (i === 0 ? seen(when.from) : i === last ? seen(when.to) : when.still || go >= part ? 1 : 0)), d = strokesOf(stops.map(({x, y}) => [x, y] as const), length * go, note ? [30, 20] : null).map(pathOf).join('');
  return (
    <AbsoluteFill style={{background: sea}}>
      <svg width={box.width} height={box.height} style={{position: 'absolute', left: 0, top: 0}}>
        {shape.shapes.map((s, i) => <path key={i} d={s.rings.map((ring) => `${pathOf(ring.map(at))}Z`).join('')} fill={s.on ? land : other} stroke={sea} strokeWidth={3} strokeLinejoin="round" />)}
        {d && <Stroke d={d} width={10} color={channel.accent} />}
        {stops.map(({x, y}, i) => <circle key={i} cx={x} cy={y} r={i === last ? mix(36, 19, shown[i]!) : i ? 12 : 16} fill={i === last ? PAPER.point : PAPER.sheet} stroke={i === last ? PAPER.sheet : EDGE} strokeWidth={5} opacity={shown[i]} />)}
      </svg>
      {stops.map(({name}, i) => <Name key={i} label={name} color={ink} edge={sea} opacity={shown[i]!} />)}
      {note && <Name label={note} color={ink} edge={sea} weight={600} opacity={shown[last]!} />}
    </AbsoluteFill>
  );
};

const MapScene = ({asset, box, portrait, channel, shape, graphic: {reveal}}: Props & {asset: AssetOf<'map'>}) => {
  const step = useStep(), {at: when, still} = reveal!, near = still ? 1 : step(Math.max(0, when - AHEAD), 1.3, move), dot = still ? 1 : step(when, 0.3), {sea, land, other, label, place} = channel.special;
  if (!shape) return <AbsoluteFill style={{background: sea}} />;
  const {region, point} = asset, {at, px, py, size, left, labelAt, labelTop} = mapLabels(asset, shape, box, portrait, channel.picture.x, near);
  const halo = (size: number, color: string): CSSProperties => ({fontSize: size, lineHeight: 1.2, whiteSpace: 'nowrap', WebkitTextStroke: `${size * 0.14}px ${color}`, paintOrder: 'stroke fill', strokeLinejoin: 'round'});
  return (
    <AbsoluteFill style={{background: sea}}>
      <svg width={box.width} height={box.height} style={{position: 'absolute'}}>
        {[false, true].flatMap((on) => shape.shapes.filter((s) => s.on === on).map((s, i) => (
          <path key={`${on}${i}`} d={s.rings.map((ring) => `M${ring.map((p) => at(p).map((n) => n.toFixed(1)).join(' ')).join('L')}Z`).join('')} fill={on ? land : other} stroke={sea} strokeWidth={3} strokeLinejoin="round" />
        )))}
        {point && <circle cx={px} cy={py} r={mix(40, 17, dot)} fill={PAPER.point} stroke={PAPER.sheet} strokeWidth={5} opacity={dot} />}
      </svg>
      <div data-text="screen" style={{position: 'absolute', left: labelAt, top: labelTop, fontWeight: 600, color: label, ...halo(40, land)}}>{region.text}</div>
      {point && <div data-text="screen" style={{position: 'absolute', left, top: py - size * 0.6, fontWeight: 700, color: place, opacity: dot, ...halo(size, sea)}}>{point.text}</div>}
    </AbsoluteFill>
  );
};

/** 우리말 원문은 고치지 않고 그대로 적는다. 칠할 대목은 말이 닿을 때 칠한다 */
const DocumentScene = ({asset, box, portrait, channel, graphic: {reveal}}: Props & {asset: AssetOf<'document'>}) => {
  const step = useStep(), {before, highlight, after, original, heading} = asset, mark = reveal!.still ? 1 : step(reveal!.at, 0.6, move);
  const {size, pad, ...place} = paperOf(asset, box, portrait), paper: CSSProperties = {...place, padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px`};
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
const NumberScene = ({asset, box, portrait, channel, ...rest}: Props & {asset: AssetOf<'number'>}) => {
  if (asset.versus) return <VersusScene {...{asset, box, portrait, channel, ...rest}} versus={asset.versus} />;
  const step = useStep(), {board, ink, hot} = channel.special, {side, width, size, middle, label} = numberOf(asset, box, portrait, channel.picture.x, channel.caption.font);
  return (
    <AbsoluteFill style={{background: board, color: ink}}>
      <div style={{position: 'absolute', left: side, width, top: middle, transform: 'translateY(-50%)'}}>
        <div data-text="screen" style={{fontSize: label, fontWeight: 600, lineHeight: 1.3, opacity: step(0.05, 0.25)}}>{asset.label}</div>
        <div data-text="screen" style={{fontSize: size, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap', color: hot}}>{asset.value}</div>
        <div style={{height: 16, marginTop: 16, width: width * step(0.5, 0.8, move), background: PAPER.bar}} />
      </div>
    </AbsoluteFill>
  );
};

/** 두 색의 명암비 */
function contrast(a: string, b: string) {
  const light = (hex: string) => { const [r, g, bl] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** 관련 사진을 어둡게 깔고 숫자를 견줄 대상과 함께 보인다. 사진의 색, 글꼴, 강조색은 템플릿을 따른다 */
const VersusScene = ({asset, versus, box, portrait, channel, scene, ...rest}: Props & {asset: AssetOf<'number'>; versus: NonNullable<AssetOf<'number'>['versus']>}) => {
  const step = useStep(), {board, ink, hot} = channel.special, {side, width, size, middle, label} = numberOf(asset, box, portrait, channel.picture.x, channel.caption.font), bars = barsOf(asset.value, versus.value), {mark, font: {family, weight}} = channel.caption, own = {fontFamily: family, fontWeight: weight};
  // 사진이 가장 밝을 때의 바탕으로 견준다
  const strong = contrast(mark.color, '#50525A') >= 3 ? mark.color : hot, line = {...own, fontSize: label, lineHeight: 1.3} as const, bar = (part: number, at: number, background: string) => bars && <div style={{height: 20, width: Math.max(8, width * part) * step(at, 0.5, move), background}} />;
  return (
    <AbsoluteFill style={{background: board, color: ink}}>
      {asset.back && <><Graded grade={channel.grade}><Cover {...{box, portrait, channel, scene, ...rest}} asset={{kind: 'photo', credit: '', ...asset.back}} /></Graded><AbsoluteFill style={{background: '#0A0C10', opacity: DIM}} /></>}
      <div style={{position: 'absolute', left: side, width, top: middle, transform: 'translateY(-50%)'}}>
        <div data-text="screen" style={{...line, opacity: step(0.05, 0.25)}}>{asset.label}</div>
        <div data-text="screen" style={{...own, fontSize: size, lineHeight: 1.2, whiteSpace: 'nowrap', color: strong}}>{asset.value}</div>
        {bar(bars?.[0] ?? 0, 0.3, strong)}
        <div data-text="screen" style={{...line, marginTop: 40, opacity: step(0.6, 0.25)}}>{versus.label} {versus.value}</div>
        <div style={{height: 12}} />
        {bar(bars?.[1] ?? 0, 0.8, '#C9CDD6')}
      </div>
    </AbsoluteFill>
  );
};

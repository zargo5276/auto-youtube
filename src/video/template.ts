import type {Look, Spot as Place9} from '../schema.ts';
import {shownBack} from '../look.ts';
import {SIZE, type Orientation} from './input.ts';

/** 영상의 모양(Look)을 틀의 자리와 크기로 바꾼다. 숫자는 시안 4와 5의 것이다 */

export type Box = {x: number; y: number; width: number; height: number};
/** baseline은 첫 줄 글자의 밑선이다 */
export type Spot = {x: number; baseline: number; size: number; align: 'left' | 'right'; width: number; lines: number};
type Area = {left: number; top: number; right: number; bottom: number};
export type Caption = {
  /** 글의 폭과 가장 많은 줄 수 */ width: number; size: number; lines: number; font: {id: Look['caption']['font']; family: string; weight: number}; color: string; outline: {color: string; width: number} | null; shadow: boolean;
  /** 자막 상자가 놓이는 자리와, 장면이 따로 정하지 않았을 때의 비율 */ area: Area; place: Place9;
  /** 아래에 로고 이미지가 있으면 상자의 가운데가 이보다 내려가지 않는다 */ most: number | null;
  /** 배경이 글보다 넓은 만큼 */ pad: Area; back: ReturnType<typeof shownBack>; mark: {numbers: boolean; color: string};
};
/** 지도, 숫자, 문서의 색 */
type Special = {sea: string; land: string; other: string; label: string; place: string; board: string; ink: string; hot: string; desk: string};
export type Channel = {
  background: string; ink: string; muted: string; outline: string | null; accent: string; special: Special;
  picture: Box; caption: Caption;
  logo: {spot: Spot; text: string} | {box: Box; right: boolean; opacity: number} | null;
  /** 출처의 자리. shown이 거짓이면 출처는 적지 않고 AI 표시만 적는다 */ credit: Spot & {shown: boolean};
  grade: {filter: string; tint: string} | null; grain: boolean; motion: number;
  /** 사진 위아래를 어둡게 해 글자가 읽히게 한다 */
  shade: string;
};

/** 줄의 높이와 윤곽선의 두께. 글자 크기의 몇 배인가 */
export const LINE = 1.36, OUTLINE = 0.17;
const box = (x: number, y: number, width: number, height: number): Box => ({x, y, width, height});

type Place = {picture: Box; caption: Pick<Caption, 'width' | 'size' | 'lines' | 'area'>; logo: Spot; credit: Spot};
type Layout = Pick<Channel, 'background' | 'ink' | 'muted' | 'outline' | 'special'> & Record<Orientation, Place>;

export const LAYOUT: Layout = {
  background: '#161C2C', ink: '#FFFFFF', muted: '#FFFFFF', outline: '#10131C',
  special: {sea: '#24344A', land: '#7F8C86', other: '#56635F', label: '#161C2C', place: '#FFFFFF', board: '#161C2C', ink: '#FFFFFF', hot: '#F4D35E', desk: '#2A3349'},
  landscape: {
    picture: box(0, 0, 1920, 1080), caption: {width: 1500, size: 62, lines: 2, area: {left: 72, top: 54, right: 1848, bottom: 1012}},
    logo: {x: 96, baseline: 94, size: 36, align: 'left', width: 800, lines: 1}, credit: {x: 1824, baseline: 90, size: 30, align: 'right', width: 900, lines: 2},
  },
  portrait: {
    picture: box(0, 0, 1080, 1920), caption: {width: 820, size: 64, lines: 2, area: {left: 48, top: 288, right: 888, bottom: 1248}},
    logo: {x: 64, baseline: 338, size: 40, align: 'left', width: 820, lines: 1}, credit: {x: 64, baseline: 398, size: 34, align: 'left', width: 820, lines: 2},
  },
};

export const FONTS: Record<Look['caption']['font'], {name: string; family: string; weight: number}> = {
  pretendard: {name: 'Pretendard', family: 'Pretendard', weight: 600}, dodum: {name: '고운돋움', family: 'Gowun Dodum', weight: 400}, batang: {name: '고운바탕', family: 'Gowun Batang', weight: 700},
};
/** 출처가 다른 자료를 한 가지 색으로 묶는다. 값은 시안 5에서 정했다 */
const TONE: Record<Look['tone'], Channel['grade']> = {
  film: {filter: 'saturate(.58) contrast(1.08) sepia(.14)', tint: '#D3D6C4'}, warm: {filter: 'saturate(.7) contrast(1.02) brightness(1.04) sepia(.42)', tint: '#F0DDBD'},
  mono: {filter: 'grayscale(1) contrast(1.15) brightness(1.02)', tint: '#DDE0E6'}, none: null,
};

/** 쇼츠 앱의 버튼과 설명에 가리지 않는 자리, 가로는 가장자리를 뺀 자리 */
export const SAFE = {
  landscape: {left: 72, top: 54, right: 1848, bottom: 1026},
  portrait: {left: 48, top: 288, right: 888, bottom: 1248},
};
const SHADE = {
  landscape: 'linear-gradient(rgba(16,19,28,.78), rgba(16,19,28,.6) 104px, transparent 230px, transparent 760px, rgba(16,19,28,.72))',
  // 세로는 글자 뒤만 어둡게 한다. 넓게 덮으면 사진이 화면의 절반밖에 보이지 않는다
  portrait: 'linear-gradient(rgba(16,19,28,.42), rgba(16,19,28,.42) 380px, transparent 540px, transparent 940px, rgba(16,19,28,.5) 1090px, rgba(16,19,28,.5) 1230px, rgba(16,19,28,.22) 1480px)',
};
/** 로고 이미지와 다른 글자 사이 */
const APART = 24;

/** 로고 파일의 이름에 크기가 들어 있다: <지문>-<가로>x<세로>.png */
export const ratioOf = (file: string) => { const [, w, h] = /-(\d+)x(\d+)\./.exec(file) ?? []; return Number(w) / Number(h) || 1; };

/** 배경이 글보다 넓은 만큼. 이미지는 양 끝의 그림이 글에 닿지 않게 더 띄운다 */
function padOf(back: Caption['back']): Area {
  const {kind, pad = 0, thick = 0} = back, all = (x: number, y: number): Area => ({left: x, right: x, top: y, bottom: y});
  if (kind === 'line') return back.side === 'left' ? {left: pad + thick + 6, right: 0, top: 0, bottom: 0} : {left: 0, right: 0, top: 0, bottom: pad * 0.5 + thick};
  return kind === 'band' || kind === 'box' ? all(pad * 1.5, pad * 0.7) : kind === 'image' ? all(pad * 2.6, pad * 0.7) : all(0, 0);
}

export const alignOf = ({x}: Place9) => (x < 0.34 ? 'left' as const : x > 0.66 ? 'right' as const : 'center' as const);
/** 위쪽에 둔 자막은 위 변을 맞추어 아래로 자라고, 나머지는 가운데를 맞춘다. 그래서 줄 수가 달라도 로고와 출처를 덮지 않는다 */
const UPPER = 0.4;
/** 자막 상자의 자리. 어떤 비율이어도 area를 넘지 않는다. wide는 가장 긴 줄의 폭이다 */
export function captionBox({size, area, pad, most}: Caption, {x, y}: Place9, rows: number, wide: number): Box {
  const width = wide + pad.left + pad.right, height = rows * LINE * size + pad.top + pad.bottom, at = area.top + y * (area.bottom - area.top), top = y < UPPER ? at : Math.min(Math.round(at), most ?? Infinity) - height / 2;
  return {x: area.left + x * Math.max(0, area.right - area.left - width), y: Math.max(area.top, Math.min(area.bottom - height, top)), width, height};
}
/** 끌어다 놓은 상자의 왼쪽 위를 비율로 */
export function spotFrom({area}: Caption, {x, y, width, height}: Box): Place9 {
  const clip = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000, full = area.bottom - area.top, top = (y - area.top) / full;
  return {x: clip((x - area.left) / Math.max(1, area.right - area.left - width)), y: clip(top < UPPER ? top : top + height / 2 / full)};
}

export function channelOf(look: Look, orientation: Orientation): Channel {
  const L = LAYOUT, portrait = orientation === 'portrait', place = L[orientation], c = look.caption, size = place.caption.size * c.size, back = shownBack(c.back.kind === 'image' && !c.back.file ? {...c.back, kind: 'none'} : c.back), pad = padOf(back), {area} = place.caption, credit = {...place.credit};
  const caption: Caption = {
    size, lines: place.caption.lines, area, place: c.place[orientation], most: null, pad, back, mark: c.mark, color: c.color, font: {id: c.font, family: FONTS[c.font].family, weight: FONTS[c.font].weight},
    width: Math.min(place.caption.width, area.right - area.left - pad.left - pad.right), outline: c.outline.size && (back.kind === 'none' || back.kind === 'line') ? {color: c.outline.color, width: size * OUTLINE * c.outline.size} : null, shadow: back.kind === 'shadow',
  };
  let logo: Channel['logo'] = look.logo.kind === 'text' && look.logo.text.trim() ? {spot: place.logo, text: look.logo.text.trim()} : null;
  if (look.logo.kind === 'image' && look.logo.file) {
    const right = look.logo.corner.endsWith('r'), low = look.logo.corner.startsWith('b'), ratio = ratioOf(look.logo.file), full = SIZE[orientation];
    const width = Math.min((full.width * look.logo.width) / 100, (portrait ? 110 : 200) * ratio), height = width / ratio;
    const [left, end, top, bottom] = portrait ? [52, 888, 300, 1230] : [72, 1848, 56, 1024];
    logo = {box: box(right ? end - width : left, low ? bottom - height : top, width, height), right, opacity: look.logo.opacity / 100};
    // 로고 이미지는 사용자가 자리와 크기를 정한다. 가운데 자막과 출처가 비켜서 겹치지 않게 한다
    const room = width + APART;
    if (low && portrait) caption.most = 1230 - height - APART - LINE * size;
    if (low && !portrait && caption.place.y > 0.7 && alignOf(caption.place) === 'center') caption.width = Math.min(caption.width, 2 * ((area.left + area.right) / 2 - left - room) - pad.left - pad.right);
    if (!low && !portrait && right) Object.assign(credit, {x: 96, align: 'left'});
    if (!low && portrait && right) credit.width -= room;
    if (!low && portrait && !right) credit.baseline = Math.max(credit.baseline, 300 + height + 44);
  }
  // 꽉 찬 세로 화면에서 로고가 없으면 출처를 그 자리로 올린다. 얼굴에 덜 걸린다
  if (portrait && !logo) credit.baseline = place.logo.baseline;
  return {
    background: L.background, ink: L.ink, muted: L.muted, outline: L.outline, accent: '#F4D35E', special: L.special,
    picture: place.picture, caption, logo, credit: {...credit, shown: look.credit},
    grade: TONE[look.tone], grain: look.grain, motion: look.power, shade: SHADE[orientation],
  };
}

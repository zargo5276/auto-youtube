import type {Template} from '../schema.ts';
import {SIZE, type Orientation} from './input.ts';

/** 영상 템플릿의 값(template.json)을 틀의 자리와 크기로 바꾼다. 숫자는 시안 4의 것이다 */

export type Box = {x: number; y: number; width: number; height: number};
/** baseline은 첫 줄 글자의 밑선이다. up이면 마지막 줄의 밑선이고 줄이 늘면 위로 자란다 */
export type Spot = {x: number; baseline: number; size: number; align: 'left' | 'right'; width: number; lines: number; up?: boolean};
export type Caption = {x: number; width: number; align: 'left' | 'center'; size: number; /** 가장 많은 줄 수 */ lines: number; at: number; /** at이 가리키는 쪽 */ from: 'top' | 'middle' | 'bottom'};
/** 지도, 숫자, 문서의 색 */
type Special = {sea: string; land: string; other: string; label: string; place: string; board: string; ink: string; hot: string; desk: string};
export type Channel = {
  layout: Template['layout'];
  background: string; ink: string; muted: string; outline: string | null; accent: string; special: Special;
  /** rise는 글자 크기 1에 견준 첫 줄 맨 위와 밑선 사이. 글꼴마다 다르다 */
  font: {family: string; weight: number; rise: number};
  picture: Box; caption: Caption;
  logo: {spot: Spot; text: string} | {box: Box; right: boolean; opacity: number} | null;
  credit: Spot | null;
  grade: {filter: string; tint: string} | null; grain: boolean; motion: number;
  /** 사진 위아래를 어둡게 해 글자가 읽히게 한다 */
  shade: string | null;
};

export const LINE = 1.36;
const SANS = {family: 'Pretendard', rise: 1.036}, SERIF = {family: 'Noto Serif KR', rise: 1.113};
const box = (x: number, y: number, width: number, height: number): Box => ({x, y, width, height});

type Place = {picture: Box; caption: Caption; logo: Spot; credit: Spot};
type Layout = Pick<Channel, 'background' | 'ink' | 'muted' | 'outline' | 'special' | 'font'> & {name: string; about: string; grade: {filter: string; tint: string}} & Record<Orientation, Place>;

export const LAYOUTS: Record<Template['layout'], Layout> = {
  full: {
    name: '꽉 찬 화면', about: '이미지가 화면을 가득 채웁니다. 자막은 아래 가운데',
    background: '#161C2C', ink: '#FFFFFF', muted: '#FFFFFF', outline: '#10131C', font: {...SANS, weight: 600},
    grade: {filter: 'saturate(.58) contrast(1.08) sepia(.14)', tint: '#D3D6C4'},
    special: {sea: '#24344A', land: '#7F8C86', other: '#56635F', label: '#161C2C', place: '#FFFFFF', board: '#161C2C', ink: '#FFFFFF', hot: '#F4D35E', desk: '#2A3349'},
    landscape: {
      picture: box(0, 0, 1920, 1080), caption: {x: 960, width: 1500, align: 'center', size: 62, lines: 2, at: 1012, from: 'bottom'},
      logo: {x: 96, baseline: 94, size: 36, align: 'left', width: 800, lines: 1}, credit: {x: 1824, baseline: 90, size: 30, align: 'right', width: 900, lines: 2},
    },
    portrait: {
      picture: box(0, 0, 1080, 1920), caption: {x: 468, width: 820, align: 'center', size: 64, lines: 2, at: 1127, from: 'middle'},
      logo: {x: 64, baseline: 338, size: 40, align: 'left', width: 820, lines: 1}, credit: {x: 64, baseline: 398, size: 34, align: 'left', width: 820, lines: 2},
    },
  },
  paper: {
    name: '신문', about: '종이 질감 위에 단색 사진. 자막은 명조체',
    background: '#E4E7EC', ink: '#1B2233', muted: '#50555F', outline: null, font: {...SERIF, weight: 700},
    grade: {filter: 'grayscale(1) contrast(1.12) brightness(1.12)', tint: '#AEBBDD'},
    special: {sea: '#CDD5E6', land: '#FFFFFF', other: '#EEF1F6', label: '#50555F', place: '#1B2233', board: '#1B2233', ink: '#FFFFFF', hot: '#F4D35E', desk: '#CDD2DB'},
    landscape: {
      picture: box(96, 72, 1400, 788), caption: {x: 96, width: 1728, align: 'left', size: 60, lines: 2, at: 940, from: 'middle'},
      logo: {x: 1544, baseline: 112, size: 36, align: 'left', width: 304, lines: 2}, credit: {x: 1544, baseline: 820, size: 30, align: 'left', width: 300, lines: 5, up: true},
    },
    portrait: {
      picture: box(48, 366, 1032, 564), caption: {x: 52, width: 830, align: 'left', size: 62, lines: 2, at: 987, from: 'top'},
      logo: {x: 52, baseline: 336, size: 40, align: 'left', width: 830, lines: 1}, credit: {x: 52, baseline: 972, size: 34, align: 'left', width: 830, lines: 1},
    },
  },
  side: {
    name: '옆 자막', about: '이미지 옆에 자막 영역이 따로 있습니다',
    background: '#12463F', ink: '#FFFFFF', muted: '#C5DAD5', outline: null, font: {...SANS, weight: 700},
    grade: {filter: 'saturate(.85) contrast(.98) brightness(1.06) sepia(.22)', tint: '#F3E7D3'},
    special: {sea: '#BFD6D0', land: '#F4EEDF', other: '#E2DDCB', label: '#50555F', place: '#1B2233', board: '#F4EEDF', ink: '#1B2233', hot: '#C2541B', desk: '#D9D2C0'},
    landscape: {
      picture: box(0, 0, 1340, 1080), caption: {x: 1400, width: 448, align: 'left', size: 58, lines: 5, at: 370, from: 'top'},
      logo: {x: 1404, baseline: 112, size: 36, align: 'left', width: 440, lines: 1}, credit: {x: 1404, baseline: 1010, size: 30, align: 'left', width: 300, lines: 3, up: true},
    },
    portrait: {
      picture: box(0, 0, 1080, 820), caption: {x: 64, width: 810, align: 'left', size: 64, lines: 2, at: 914, from: 'top'},
      logo: {x: 64, baseline: 886, size: 40, align: 'left', width: 810, lines: 1}, credit: {x: 64, baseline: 1232, size: 34, align: 'left', width: 810, lines: 2, up: true},
    },
  },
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

export function channelOf(t: Template, orientation: Orientation): Channel {
  const L = LAYOUTS[t.layout], portrait = orientation === 'portrait', place = L[orientation], caption = {...place.caption, size: place.caption.size * t.caption_size}, credit = {...place.credit};
  let logo: Channel['logo'] = t.logo.kind === 'text' && t.logo.text.trim() ? {spot: place.logo, text: t.logo.text.trim()} : null;
  if (t.logo.kind === 'image' && t.logo.file) {
    const right = t.logo.corner.endsWith('r'), low = t.logo.corner.startsWith('b'), ratio = ratioOf(t.logo.file), full = SIZE[orientation];
    const width = Math.min((full.width * t.logo.width) / 100, (portrait ? 110 : 200) * ratio), height = width / ratio;
    const [left, end, top, bottom] = portrait ? [52, 888, 300, 1230] : [72, 1848, 56, 1024];
    logo = {box: box(right ? end - width : left, low ? bottom - height : top, width, height), right, opacity: t.logo.opacity / 100};
    // 로고 이미지는 사용자가 자리와 크기를 정한다. 자막과 출처가 비켜서 겹치지 않게 한다
    const room = width + APART;
    if (t.layout === 'full') {
      if (low && portrait) caption.at = Math.min(caption.at, 1230 - height - APART - LINE * caption.size);
      if (low && !portrait) caption.width = Math.min(caption.width, 2 * (caption.x - left - room));
      if (!low && !portrait && right) Object.assign(credit, {x: 96, align: 'left'});
      if (!low && portrait && right) credit.width -= room;
      if (!low && portrait && !right) credit.baseline = Math.max(credit.baseline, 300 + height + 44);
    } else if (low && (t.layout === 'paper' || portrait)) {
      const text = t.layout === 'paper' ? caption : credit, edge = right ? end - room : text.x + text.width;
      if (!right) text.x = left + room;
      text.width = Math.min(text.width, edge - text.x);
      if (right && !portrait) credit.baseline = Math.min(credit.baseline, bottom - height - APART);
    } else if (low && right) credit.width = Math.min(credit.width, end - room - credit.x);
  }
  // 꽉 찬 세로 화면에서 로고가 없으면 출처를 그 자리로 올린다. 얼굴에 덜 걸린다
  if (t.layout === 'full' && portrait && !logo) credit.baseline = place.logo.baseline;
  return {
    layout: t.layout, background: L.background, ink: L.ink, muted: L.muted, outline: L.outline, accent: '#F4D35E', special: L.special, font: L.font,
    picture: place.picture, caption, logo, credit: t.credit ? credit : null,
    grade: t.grade ? L.grade : null, grain: t.grain, motion: t.motion, shade: t.layout === 'full' ? SHADE[orientation] : null,
  };
}

import type {CaptionPart, Timeline} from './timeline.ts';

export const LAYOUT_LOG = 'layout:', CAPTIONS_LOG = 'captions:';
export type TextBox = {role: string; text: string; lines: number; size: number; left: number; top: number; right: number; bottom: number};
/** 한 장에 실제로 그려진 글자들 */
export type FrameLayout = {frame: number; texts: TextBox[]};

/** 장면마다 글자를 재는 때. 전환과 등장이 끝난 뒤다 */
export const checkedFrame = ({from, frames}: Timeline['scenes'][number]) => from + Math.floor(frames * 0.9);
export const framesToCheck = ({scenes}: Timeline, captions: CaptionPart[]) => [...scenes.map(checkedFrame), ...captions.map((c) => c.from + Math.floor(c.frames / 2))];

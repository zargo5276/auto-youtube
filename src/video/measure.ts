import type {Measure} from './timeline.ts';

let pen: CanvasRenderingContext2D | undefined;
/** 글꼴로 글의 폭을 잰다. 글꼴을 읽은 뒤에 불러야 맞다. 돌려주는 값은 글자 크기 1의 폭이다 */
export const measureWith = (family: string, weight: number): Measure => (text) => {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = `${weight} 100px "${family}"`;
  return pen.measureText(text).width / 100;
};

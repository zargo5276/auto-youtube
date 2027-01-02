import type {Item} from '../brief.ts';

/** 다른 화면의 버튼으로 세부 정하기를 열 때, 도착하면 바로 적을 수 있게 펼칠 항목. 한 번만 쓴다 */
let item: Item | null = null;
export const wantItem = (next: Item) => { item = next; };
export const takeItem = (mine: Item) => { if (item !== mine) return false; item = null; return true; };

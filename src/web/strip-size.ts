import {useSyncExternalStore} from 'react';

/** 타임라인을 접었는지와 장면 그림의 높이. 편집, 자료, 완성 화면이 함께 쓰고 이 브라우저에 남는다 */
export type StripSize = {folded: boolean; /** 없으면 창의 크기에 맞춘 값 */ height: number | null};
/** 장면 그림의 높이(px)가 오갈 수 있는 범위 */
export const CLIP = [40, 160] as const;
const KEY = 'strip', clamp = (n: number) => Math.round(Math.min(CLIP[1], Math.max(CLIP[0], n)));

function load(): StripSize {
  try {
    const {folded, height} = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<StripSize>;
    return {folded: folded === true, height: typeof height === 'number' && Number.isFinite(height) ? clamp(height) : null};
  } catch { return {folded: false, height: null}; }
}
let now = load();
const watchers = new Set<() => void>();
export function resizeStrip(next: Partial<StripSize>) {
  now = {...now, ...next, ...(typeof next.height === 'number' && {height: clamp(next.height)})};
  try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { /* 저장하지 못해도 지금 화면에서는 바뀐다 */ }
  for (const watcher of watchers) watcher();
}
export const useStripSize = () => useSyncExternalStore((watcher) => { watchers.add(watcher); return () => void watchers.delete(watcher); }, () => now);

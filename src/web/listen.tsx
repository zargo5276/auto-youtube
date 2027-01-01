import {useEffect, useSyncExternalStore} from 'react';
import css from './pages/Dub.module.css';
import {IconButton, toast} from './ui.tsx';

/** 짧은 소리를 한 번에 하나만 듣는다. 더빙과 목소리 화면이 함께 쓴다 */

/** 기본 목소리. 번호는 음성 모델 안의 화자다 */
export const VOICES = [{id: 0, name: '여성 목소리', about: '기본 목소리'}, {id: 2, name: '낮은 여성 목소리', about: '낮은 음의 해설'}, {id: 5, name: '높은 남성 목소리', about: '높은 음의 해설'}, {id: 6, name: '남성 목소리', about: '낮은 음의 해설'}];

const audio = new Audio(), watchers = new Set<() => void>();
let playing: string | null = null;
function setPlaying(next: string | null) { playing = next; for (const w of watchers) w(); }
audio.onended = () => setPlaying(null);
function play(src: string) {
  if (playing === src) { audio.pause(); return setPlaying(null); }
  audio.src = src;
  setPlaying(src);
  audio.play().catch((e: unknown) => {
    // 다른 음성을 눌러 끊긴 것은 오류가 아니다
    if (e instanceof DOMException && e.name === 'AbortError') return;
    setPlaying(null);
    toast('음성을 재생하지 못했습니다. 다시 눌러 주세요');
  });
}
export function Listen({src, label}: {src: string; label: string}) {
  const on = useSyncExternalStore((w) => { watchers.add(w); return () => void watchers.delete(w); }, () => playing) === src;
  useEffect(() => () => { if (playing === src) { audio.pause(); setPlaying(null); } }, [src]);
  return <IconButton icon={on ? 'pause' : 'play'} label={on ? `${label} 멈추기` : `${label} 듣기`} className={css.play} onClick={(e) => { e.stopPropagation(); play(src); }} />;
}

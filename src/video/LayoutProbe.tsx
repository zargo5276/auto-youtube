import {useEffect, useLayoutEffect} from 'react';
import {useCurrentFrame} from 'remotion';
import {CAPTIONS_LOG, LAYOUT_LOG, type FrameLayout, type TextBox} from './layout.ts';
import type {CaptionPart} from './timeline.ts';

/** 정한 장마다 실제로 그려진 글자의 자리와 줄 수를 기록한다. 완성 검사가 이것을 본다. 글꼴로 나눈 자막도 한 번 적어 자막 파일을 만들게 한다 */
export const LayoutProbe = ({frames, captions}: {frames: Set<number>; captions: CaptionPart[]}) => {
  const frame = useCurrentFrame(), on = frames.has(frame);
  useLayoutEffect(() => {
    if (on) console.log(LAYOUT_LOG + JSON.stringify({frame, texts: textsOf(document.body)} satisfies FrameLayout));
  }, [on, frame]);
  useEffect(() => console.log(CAPTIONS_LOG + JSON.stringify(captions)), [captions]);
  return null;
};

export const textsOf = (root: Element) => [...root.querySelectorAll<HTMLElement>('[data-text]')].filter((el) => el.checkVisibility({opacityProperty: true})).map((el): TextBox => {
  const size = parseFloat(getComputedStyle(el).fontSize), px = (n: number) => Math.round(n), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), rects: DOMRect[] = [];
  // 줄을 감싼 상자까지 세지 않게 글만 잰다
  while (walk.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(walk.currentNode);
    // 정한 줄을 넘어 가려진 글은 세지 않는다
    rects.push(...[...range.getClientRects()].filter((r) => r.top < el.getBoundingClientRect().bottom - 1));
  }
  // 글꼴이 잡아 두는 위아래의 빈 곳은 글꼴마다 다르다. 글자 크기만큼만 본다
  const spare = Math.max(0, ...rects.map((r) => r.height - size)) / 2;
  return {
    role: el.dataset.text!, text: el.textContent, lines: new Set(rects.map((r) => px(r.top))).size, size,
    left: px(Math.min(...rects.map((r) => r.left))), right: px(Math.max(...rects.map((r) => r.right))), top: px(Math.min(...rects.map((r) => r.top)) + spare), bottom: px(Math.max(...rects.map((r) => r.bottom)) - spare),
  };
});

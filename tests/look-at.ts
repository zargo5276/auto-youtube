import type {Page} from 'playwright-core';

/** 화면을 눈 대신 재는 것 */

/** 글자와 바탕의 명암비가 4.5(큰 글자는 3)에 못 미치는 글. 그림이나 영상 위의 글과 쓸 수 없는 버튼은 뺀다 */
export const faint = (page: Page) => page.evaluate(() => {
  const parse = (c: string) => { const n = (c.match(/[\d.]+/g) ?? []).map(Number); return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1] as const; };
  const light = ([r, g, b]: readonly number[]) => { const f = (x: number) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!); };
  const over = (top: readonly number[], under: readonly number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
  const found: string[] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement!, text = walk.currentNode.textContent!.trim(), box = el.getBoundingClientRect(), style = getComputedStyle(el);
    if (!text || !box.width || !box.height || style.visibility === 'hidden' || el.closest('[data-film], :disabled, [aria-disabled=true], [inert], script, style, option')) continue;
    const layers: (readonly number[])[] = [];
    let at: Element | null = el, skip = false;
    for (; at; at = at.parentElement) { const s = getComputedStyle(at), bg = parse(s.backgroundColor); if (bg[3] > 0) layers.push(bg); if (bg[3] === 1) break; /* 고른 칸의 바탕은 버튼이 아니라 부모의 ::before가 미끄러져 와서 그린다 */ if ((at.getAttribute('aria-pressed') === 'true' || at.hasAttribute('aria-current')) && at.parentElement) { const slid = getComputedStyle(at.parentElement, '::before'), under = parse(slid.backgroundColor); if (slid.content !== 'none' && slid.position === 'absolute' && under[3] === 1) { layers.push(under); break; } } if (Number(s.opacity) < 1 || at.parentElement?.querySelector(':scope > img, :scope > video')) { skip = bg[3] < 1; } }
    if (skip) continue;
    const back = layers.reverse().reduce<readonly number[]>((under, top) => over(top, under), [255, 255, 255]), ink = over(parse(style.color), back), [a, b] = [light(ink), light(back)].sort((x, y) => y - x) as [number, number], ratio = (a + 0.05) / (b + 0.05), size = parseFloat(style.fontSize), big = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (big ? 3 : 4.5)) found.push(`${ratio.toFixed(2)} ${style.color} ${text.slice(0, 24)}`);
  }
  return [...new Set(found)];
});
/** 옆으로 넘친 곳. 스스로 옆으로 넘기는 상자 안은 뺀다 */
export const wide = (page: Page) => page.evaluate(() => [...(document.documentElement.scrollWidth > innerWidth ? [`화면 ${document.documentElement.scrollWidth}`] : []), ...[...document.querySelectorAll('body *')].filter((e) => {
  const {right, width} = e.getBoundingClientRect();
  if (!width || right <= innerWidth + 1) return false;
  for (let at = e.parentElement; at; at = at.parentElement) if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(at).overflowX) && at.getBoundingClientRect().right <= innerWidth + 1) return at.tagName === 'MAIN' || at === document.body;
  return true;
}).slice(0, 5).map((e) => `${e.tagName} ${e.textContent?.slice(0, 20)} ${Math.round(e.getBoundingClientRect().right)}`)]);
/** JPG와 PNG 파일의 크기 */
export function sizeOf(b: Buffer): {width: number; height: number} {
  if (b.readUInt32BE(0) === 0x89504e47) return {width: b.readUInt32BE(16), height: b.readUInt32BE(20)};
  for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) if (b[i] === 0xff && [0xc0, 0xc1, 0xc2].includes(b[i + 1]!)) return {width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5)};
  throw new Error('크기를 읽지 못했습니다');
}

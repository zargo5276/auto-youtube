import type {Media, Project} from '../schema.ts';
import {aimOf, cropOf, fit, LEAD, placesOf, SIZE, THUMB, type Box, type Fitted, type Plan} from '../thumbnail.ts';

/** 썸네일을 이 브라우저의 canvas에 그리고 파일로 만든다. 서버는 사진만 준다. 배치와 줄 나누기의 규칙은 src/thumbnail.ts에 있다 */
type Item = Media['media'][number];
type Side = Project['format'];

const pictures = new Map<string, Promise<HTMLImageElement>>();
/** 사진은 한 번만 받는다. 받지 못하면 다음에 다시 받는다 */
export function pictureOf(src: string): Promise<HTMLImageElement> {
  const had = pictures.get(src);
  if (had) return had;
  const made = new Promise<HTMLImageElement>((yes, no) => { const img = new Image(); img.onload = () => yes(img); img.onerror = () => no(new Error('사진을 열지 못했습니다')); img.src = src; });
  pictures.set(src, made);
  made.catch(() => pictures.delete(src));
  return made;
}
/** 색과 글꼴은 tokens.css의 것을 쓴다 */
function tokens() {
  const style = getComputedStyle(document.documentElement), of = (name: string) => style.getPropertyValue(name).trim();
  return {mark: of('--mark'), ink: of('--mark-ink'), dark: of('--sheet'), light: of('--on-dark'), font: of('--disp')};
}
/** 이 글의 글꼴을 모두 받은 뒤에 그린다. 드물게 쓰는 한글은 다른 파일에 있다 */
export const fontFor = (text: string) => document.fonts.load(`700 100px ${tokens().font}`, text || '가').catch(() => []);

/** 받은 사진으로 바로 그린다. scale은 작은 그림을 선명하게 그릴 때 쓴다. 글자 크기를 돌려준다 */
export function paint(canvas: HTMLCanvasElement, plan: Plan, side: Side, photo: {img: HTMLImageElement; of: Item} | null, scale = 1): Fitted {
  const {w, h} = SIZE[side], look = tokens(), place = placesOf(plan.layout, plan.spot, side), g = canvas.getContext('2d')!;
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.fillStyle = look.dark; g.fillRect(0, 0, w, h);
  if (place.panel) { g.fillStyle = plan.layout === 'band' ? look.light : look.dark; g.fillRect(place.panel.x, place.panel.y, place.panel.w, place.panel.h); }
  if (photo) {
    // 그림 파일의 크기가 적혀 있지 않은 것(SVG)은 자료에 적은 크기로 본다
    const size = {width: photo.img.naturalWidth || photo.of.width || w, height: photo.img.naturalHeight || photo.of.height || h}, c = cropOf(size, place.photo, plan.focus, plan.center, aimOf(plan.layout, plan.spot));
    g.drawImage(photo.img, c.x, c.y, c.w, c.h, place.photo.x, place.photo.y, place.photo.w, place.photo.h);
  }
  const fontAt = (px: number) => `700 ${px}px ${look.font}`, tape = plan.layout === 'full', /** 줄마다 까는 면의 좌우 여백은 글자 크기에 따른다 */ room = tape ? 0.44 : 0;
  g.font = fontAt(100);
  const fitted = fit(plan.text, place.text, place, (line) => g.measureText(line).width + room * 100), {size, lines} = fitted, tall = lines.length * size * LEAD, {text} = place;
  g.font = fontAt(size); g.textBaseline = 'alphabetic';
  const top = place.stick === 'top' ? text.y : place.stick === 'end' ? text.y + text.h - tall : text.y + (text.h - tall) / 2;
  lines.forEach((line, i) => {
    const last = i === lines.length - 1, width = g.measureText(line).width, full = width + room * size, x = place.right ? text.x + text.w - full : text.x, y = top + i * size * LEAD, base = y + size * 0.97, row = {x, y, w: width, h: size * LEAD};
    if (tape) { g.fillStyle = last ? look.mark : look.dark; g.fillRect(x, y, full, row.h + (last ? 0 : 1)); }
    if (last && plan.layout === 'band') highlight(g, row, size, look.mark);
    if (last && plan.layout === 'half') pencil(g, row, size, look.mark);
    g.fillStyle = tape ? (last ? look.ink : look.light) : plan.layout === 'half' ? look.light : look.ink;
    g.fillText(line, x + (room * size) / 2, base);
  });
  return fitted;
}
/** 형광펜. 글자의 아래쪽 절반에 칠한다 */
function highlight(g: CanvasRenderingContext2D, {x, y, w}: Box, size: number, color: string) {
  const over = size * 0.08, a = y + size * 0.6, b = y + size * 1.1;
  g.fillStyle = color; g.beginPath(); g.moveTo(x - over, a + size * 0.03); g.lineTo(x + w + over * 1.4, a); g.lineTo(x + w + over, b); g.lineTo(x - over * 1.3, b + size * 0.03); g.closePath(); g.fill();
}
/** 색연필로 그은 밑줄 */
function pencil(g: CanvasRenderingContext2D, {x, y, w}: Box, size: number, color: string) {
  const at = y + size * 1.2;
  g.strokeStyle = color; g.lineWidth = size * 0.1; g.lineCap = 'round'; g.beginPath(); g.moveTo(x + size * 0.04, at + size * 0.05); g.bezierCurveTo(x + w * 0.3, at - size * 0.05, x + w * 0.7, at - size * 0.03, x + w * 0.99, at); g.stroke();
}

const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('이미지를 만들지 못했습니다'))), type, quality));
/** 2MB를 넘지 않는 파일. PNG가 넘으면 JPG로 바꾸고, JPG가 넘으면 품질을 낮춘다 */
export async function fileOf(canvas: HTMLCanvasElement, want: 'png' | 'jpg'): Promise<{blob: Blob; type: 'png' | 'jpg'}> {
  if (want === 'png') { const blob = await blobOf(canvas, 'image/png'); if (blob.size <= THUMB.bytes) return {blob, type: 'png'}; }
  for (const quality of [0.92, 0.84, 0.74, 0.6]) { const blob = await blobOf(canvas, 'image/jpeg', quality); if (blob.size <= THUMB.bytes) return {blob, type: 'jpg'}; }
  return {blob: await blobOf(canvas, 'image/jpeg', 0.4), type: 'jpg'};
}
/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
export const nameOf = (title: string, type: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '영상'} 썸네일.${type}`;

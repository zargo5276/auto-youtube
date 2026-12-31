let cached = '';

/** 필름 알갱이 무늬. 늘 같은 무늬가 나오도록 씨앗을 고정한다 */
export function noise() {
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!, image = ctx.createImageData(256, 256);
  let r = 7;
  for (let i = 0; i < image.data.length; i += 4) {
    r = (r * 16807) % 2147483647;
    image.data.fill(r % 256, i, i + 3);
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return (cached = canvas.toDataURL());
}

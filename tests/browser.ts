import assert from 'node:assert/strict';
import path from 'node:path';
import {chromium, type Browser, type Page} from 'playwright-core';

/** 화면 검사가 함께 쓰는 것. 두 크기로 열어 콘솔 오류 0, 바깥 요청 0, 1차에 숨길 말 0, 넘치는 글 0을 본다. SHOTS에 폴더를 적으면 캡처를 남긴다 */
const shots = process.env.SHOTS;
const SIZES = [{width: 1440, height: 900}, {width: 1280, height: 720}];
const HIDDEN = ['쇼츠 만들기', '유튜브 영상', '쇼츠로도', '내 목소리', 'AI 이미지', 'AI 영상', '참고 영상', 'Gemini API', 'ElevenLabs', '시안'];

export async function open(url: string) {
  const browser: Browser = await chromium.launch({channel: 'msedge'}), page: Page = await browser.newPage({viewport: SIZES[0], reducedMotion: 'reduce'}), wrong: string[] = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) wrong.push(`콘솔: ${m.text()}`); });
  page.on('pageerror', (e) => wrong.push(`오류: ${e.message}`));
  page.on('request', (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) wrong.push(`바깥 요청: ${r.url()}`); });
  page.setDefaultTimeout(15_000);
  const shot = async (name: string, width = 1440) => { if (shots) await page.screenshot({path: path.join(shots, `${name}-${width}.png`)}); };
  return {
    browser, page, wrong, shot,
    async look(name: string) {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.evaluate(() => document.fonts.ready);
        await shot(name, size.width);
        const over = await page.evaluate(() => [...document.querySelectorAll('button, h1, h2, dt, dd, td, th, header *, aside *, nav *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && !['inline', 'contents'].includes(getComputedStyle(e).display) && getComputedStyle(e).textOverflow !== 'ellipsis' && !(e instanceof HTMLInputElement) && !e.closest('[data-film]')).map((e) => `${e.tagName} ${e.className} ${e.textContent?.slice(0, 30)}`));
        assert.deepEqual(over, [], `${name} ${size.width}: 넘치는 글`);
        const text = await page.locator('body').innerText();
        assert.deepEqual(HIDDEN.filter((word) => text.includes(word)), [], `${name}: 1차에 숨길 말`);
      }
      await page.setViewportSize(SIZES[0]!);
      assert.deepEqual(wrong, [], name);
    },
    button: (name: string | RegExp) => page.getByRole('button', {name, exact: typeof name === 'string'}),
    ready: (text: string) => page.getByText(text, {exact: true}).first().waitFor(),
  };
}

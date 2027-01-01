import {MOST} from '../../models.ts';
import {cached} from '../cache.ts';
import {AppError} from '../files.ts';
import {download} from './download.ts';

/** 웹 페이지의 글만 남긴다. 받은 글은 자료일 뿐이고 AI에게도 자료로만 넘긴다 */

const LIMIT = {bytes: 2 * 1024 * 1024, seconds: 15}, LETTERS = MOST.page;
export type Page = {url: string; title: string; text: string};

export const readPage = (url: string, signal?: AbortSignal) => cached(`page ${url}`, async (): Promise<Page> => {
  const reply = await download(url, {...LIMIT, signal});
  if (reply.status !== 200) throw new AppError('broken', `페이지를 열지 못했습니다(${reply.status})`, '주소를 확인하거나 글을 직접 붙여넣어 주세요.');
  if (!/text\/(html|plain)|application\/xhtml/.test(reply.type)) throw new AppError('bad_file', '글이 있는 웹 페이지가 아닙니다', '글을 직접 붙여넣어 주세요.');
  const html = decode(reply.bytes, reply.type), page = /text\/plain/.test(reply.type) ? {title: '', text: html} : textOf(html);
  const text = page.text.slice(0, LETTERS).trim();
  if (text.length < 80) throw new AppError('broken', '페이지에서 글을 찾지 못했습니다', '글을 직접 붙여넣어 주세요.');
  return {url: reply.url, title: page.title || new URL(reply.url).hostname, text};
});

function decode(bytes: Buffer, type: string) {
  const name = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString('latin1'))?.[1] ?? 'utf-8';
  try { return new TextDecoder(name).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', middot: '·', bull: '•',
  deg: '°', times: '×', frac12: '½', eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', iacute: 'í', uuml: 'ü', ouml: 'ö', auml: 'ä', ntilde: 'ñ', ccedil: 'ç', copy: '©', reg: '®',
};
export const unescape = (text: string) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex: string, dec: string, name: string) => {
  if (name) return NAMED[name] ?? NAMED[name.toLowerCase()] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
/** 태그를 지운 한 줄. 설명처럼 짧은 글에만 쓴다 */
export const plainText = (html: string) => unescape(html.slice(0, 5000).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const RAW = ['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'title', 'textarea'];
const ASIDE = ['nav', 'header', 'footer', 'aside', 'form', 'button', 'select'];
const BREAKS = ['br', 'p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'table', 'section', 'article', 'main', 'blockquote', 'figcaption', 'dd', 'dt'];
const tidy = (text: string) => unescape(text).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

/** 한 번만 훑는다. 정규식으로 태그의 짝을 찾으면 일부러 꼬아 놓은 페이지에서 서버가 오래 멈춘다 */
export function textOf(html: string) {
  const lower = html.toLowerCase(), body: Record<'article' | 'main', string> = {article: '', main: ''}, depth: Record<string, number> = {};
  let all = '', title = '', at = 0;
  const add = (text: string) => {
    if (ASIDE.some((name) => depth[name])) return;
    all += text;
    for (const name of ['article', 'main'] as const) if (depth[name]) body[name] += text;
  };
  while (at < html.length) {
    const start = html.indexOf('<', at);
    add(html.slice(at, start < 0 ? undefined : start));
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const end = html.indexOf('>', start);
    if (end < 0) break;
    const name = /^<\/?([a-z][a-z0-9]*)/.exec(lower.slice(start, start + 20))?.[1] ?? '', closing = html[start + 1] === '/';
    at = end + 1;
    if (!closing && RAW.includes(name)) {
      const close = lower.indexOf(`</${name}`, at);
      if (close < 0) break; // 닫지 않았으면 브라우저도 끝까지 그 태그 안으로 본다
      if (name === 'title') title ||= plainText(html.slice(at, close));
      at = close;
      continue;
    }
    if (BREAKS.includes(name)) add('\n');
    if ((ASIDE.includes(name) || name === 'article' || name === 'main') && html[end - 1] !== '/') depth[name] = Math.max(0, (depth[name] ?? 0) + (closing ? -1 : 1));
  }
  // 본문 태그가 있으면 그 안만. 너무 짧으면 목록이나 요약이라 전체를 본다
  return {title, text: [body.article, body.main].map(tidy).find((text) => text.length > 500) ?? tidy(all)};
}

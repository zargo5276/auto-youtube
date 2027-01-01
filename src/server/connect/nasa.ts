import {z} from 'zod';
import {usableOf} from '../../brief.ts';
import {getJson, type Found, type Page, type Want} from './found.ts';
import {plainText} from './page.ts';

const LinkTo = z.object({href: z.string(), rel: z.string(), render: z.string().optional(), width: z.number().optional(), height: z.number().optional()});
const Answer = z.object({collection: z.object({metadata: z.object({total_hits: z.number().optional()}).optional(), items: z.array(z.object({
  data: z.array(z.object({nasa_id: z.string(), title: z.string(), media_type: z.string(), description: z.string().optional(), date_created: z.string().optional(), photographer: z.string().optional(), secondary_creator: z.string().optional(), center: z.string().optional()})),
  links: z.array(LinkTo).optional(),
}))})});

/** NASA의 자료라도 저작권자가 따로 있거나 허락이 필요하다고 적힌 것이 있다. "저작권 없음"이라고 적힌 것까지 걸려도 안전한 쪽이라 그대로 둔다 */
export const isHeld = (...texts: (string | null | undefined)[]) => /copyright|[©ⓒ]|\(c\)|courtesy|permission|general release|rights reserved/i.test(texts.join(' '));

const https = (href: string) => new URL(href.replace(/^http:/, 'https:')).href;

/** 영상 클립은 받을 주소와 길이가 검색 결과에 없다. 고르기 전에 clipsOfNasa로 묻는다. 크기도 그림의 것이라 받은 뒤에 다시 잰다 */
export async function searchNasa(q: string, {page, kind}: Want, signal?: AbortSignal): Promise<Page> {
  const url = new URL('https://images-api.nasa.gov/search');
  url.search = new URLSearchParams({q, media_type: {photo: 'image', clip: 'video', any: 'image,video'}[kind], page_size: '12', page: String(page)}).toString();
  const {metadata, items: got} = Answer.parse(await getJson(url, signal)).collection, items = got.flatMap((item): Found[] => {
    const about = item.data[0], links = (item.links ?? []).filter((l) => l.render === 'image'), size = (name: string) => links.find((l) => l.href.includes(`~${name}.`));
    const thumb = size('small') ?? size('medium') ?? links[0], large = size('large') ?? size('orig') ?? links[0], measured = [large, ...links].find((l) => l?.width && l.height);
    if (!about || !thumb || !large || !measured) return [];
    const clip = about.media_type === 'video';
    return [{
      source: 'nasa', source_id: about.nasa_id, kind: clip ? 'clip' : 'photo', title: plainText(about.title).slice(0, 200), description: plainText(about.description ?? '').slice(0, 1000), date: about.date_created?.slice(0, 10) ?? null,
      author: about.photographer ?? null, page_url: `https://images.nasa.gov/details/${encodeURIComponent(about.nasa_id)}`, license: 'NASA 이용 지침', use: isHeld(about.title, about.description, about.photographer, about.secondary_creator) ? 'ask' : 'credit', credit: `NASA ${about.nasa_id}`,
      thumb_url: https(thumb.href), file_url: clip ? null : https(large.href), width: measured.width!, height: measured.height!, seconds: null,
    }];
  });
  return {items, total: usableOf(metadata?.total_hits, got.length, items.length)};
}

const Files = z.object({collection: z.object({items: z.array(z.object({href: z.string()}))})});
/** 영상 클립의 받을 주소를 큰 것부터 */
export async function clipsOfNasa(id: string, signal?: AbortSignal): Promise<string[]> {
  const {collection} = Files.parse(await getJson(new URL(`https://images-api.nasa.gov/asset/${encodeURIComponent(id)}`), signal)), all = collection.items.map((i) => https(i.href));
  return ['large', 'medium', 'small'].flatMap((size) => all.find((href) => href.endsWith(`~${size}.mp4`)) ?? []);
}

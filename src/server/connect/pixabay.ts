import {z} from 'zod';
import {account} from '../account.ts';
import {AppError, pixabayKey} from '../files.ts';
import {getJson, pause, type Found, type Page, type Want} from './found.ts';

/** 이 API로 받을 수 있는 수. 많아야 500이다 */
const Total = z.number().default(0);
const Photos = z.object({totalHits: Total, hits: z.array(z.object({id: z.number(), pageURL: z.string(), tags: z.string(), webformatURL: z.string(), largeImageURL: z.string(), imageWidth: z.number(), imageHeight: z.number(), user: z.string()}))});
const Film = z.object({url: z.string(), width: z.number(), height: z.number(), thumbnail: z.string()});
const Clips = z.object({totalHits: Total, hits: z.array(z.object({id: z.number(), pageURL: z.string(), tags: z.string(), duration: z.number(), user: z.string(), videos: z.object({large: Film.optional(), medium: Film, small: Film})}))});

/** 키 하나로 1분에 100번까지다. 조금 모자라게 쓴다. 키가 사람마다 다르므로 따로 센다 */
const PER_MINUTE = 90;
const all = new Map<string, number[]>();
async function turn(signal?: AbortSignal) {
  const {id} = account(), sent = (all.get(id) ?? []).filter((at) => at > Date.now() - 60_000);
  all.set(id, sent);
  if (sent.length >= PER_MINUTE) await pause.wait(sent[0]! + 60_000 - Date.now(), signal);
  sent.push(Date.now());
}

async function ask(path: string, q: string, count: number, page: number, signal?: AbortSignal) {
  const key = pixabayKey();
  if (!key) throw new AppError('not_ready', 'Pixabay API 키가 없습니다', '설정에서 API 키를 입력해 주세요.');
  await turn(signal);
  const url = new URL(`https://pixabay.com/api/${path}`);
  url.search = new URLSearchParams({key, q: q.slice(0, 100), lang: /[가-힣]/.test(q) ? 'ko' : 'en', per_page: String(count), page: String(page), safesearch: 'true'}).toString();
  return getJson(url, signal);
}

export async function searchPixabay(q: string, {page, kind}: Want, signal?: AbortSignal): Promise<Page> {
  const none = {totalHits: 0, hits: []}, {hits: photos, totalHits: a} = kind === 'clip' ? none : Photos.parse(await ask('', q, 8, page, signal)), {hits: clips, totalHits: b} = kind === 'photo' ? none : Clips.parse(await ask('videos/', q, kind === 'clip' ? 8 : 4, page, signal));
  const same = {source: 'pixabay', description: '', date: null, license: 'Pixabay 콘텐츠 라이선스', use: 'ok'} as const;
  const items = [
    ...photos.map((h): Found => ({
      ...same, source_id: `photo-${h.id}`, kind: 'photo', title: h.tags, author: h.user, page_url: h.pageURL, credit: `Pixabay ${h.user}`,
      thumb_url: h.webformatURL, file_url: h.largeImageURL, width: h.imageWidth, height: h.imageHeight, seconds: null,
    })),
    ...clips.map((h): Found => {
      const film = h.videos.large?.width ? h.videos.large : h.videos.medium;
      return {...same, source_id: `clip-${h.id}`, kind: 'clip', title: h.tags, author: h.user, page_url: h.pageURL, credit: `Pixabay ${h.user}`, thumb_url: film.thumbnail, file_url: film.url, width: film.width, height: film.height, seconds: h.duration};
    }),
  ];
  // 모두 쓸 수 있는 조건이라 비율을 곱하지 않는다
  return {items, total: Math.max(items.length, a + b)};
}

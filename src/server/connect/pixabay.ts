import {z} from 'zod';
import {AppError, pixabayKey} from '../files.ts';
import {getJson, pause, type Found, type Want} from './found.ts';

const Photos = z.object({hits: z.array(z.object({id: z.number(), pageURL: z.string(), tags: z.string(), webformatURL: z.string(), largeImageURL: z.string(), imageWidth: z.number(), imageHeight: z.number(), user: z.string()}))});
const Film = z.object({url: z.string(), width: z.number(), height: z.number(), thumbnail: z.string()});
const Clips = z.object({hits: z.array(z.object({id: z.number(), pageURL: z.string(), tags: z.string(), duration: z.number(), user: z.string(), videos: z.object({large: Film.optional(), medium: Film, small: Film})}))});

/** 1분에 100번까지다. 조금 모자라게 쓴다 */
const PER_MINUTE = 90;
let sent: number[] = [];
async function turn(signal?: AbortSignal) {
  sent = sent.filter((at) => at > Date.now() - 60_000);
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

export async function searchPixabay(q: string, {page, kind}: Want, signal?: AbortSignal): Promise<Found[]> {
  const photos = kind === 'clip' ? [] : Photos.parse(await ask('', q, 8, page, signal)).hits, clips = kind === 'photo' ? [] : Clips.parse(await ask('videos/', q, kind === 'clip' ? 8 : 4, page, signal)).hits;
  const same = {source: 'pixabay', description: '', date: null, license: 'Pixabay 콘텐츠 라이선스', use: 'ok'} as const;
  return [
    ...photos.map((h): Found => ({
      ...same, source_id: `photo-${h.id}`, kind: 'photo', title: h.tags, author: h.user, page_url: h.pageURL, credit: `Pixabay ${h.user}`,
      thumb_url: h.webformatURL, file_url: h.largeImageURL, width: h.imageWidth, height: h.imageHeight, seconds: null,
    })),
    ...clips.map((h): Found => {
      const film = h.videos.large?.width ? h.videos.large : h.videos.medium;
      return {...same, source_id: `clip-${h.id}`, kind: 'clip', title: h.tags, author: h.user, page_url: h.pageURL, credit: `Pixabay ${h.user}`, thumb_url: film.thumbnail, file_url: film.url, width: film.width, height: film.height, seconds: h.duration};
    }),
  ];
}

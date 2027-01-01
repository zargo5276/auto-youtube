import fs from 'node:fs';
import path from 'node:path';
import {network} from '../src/server/connect/download.ts';
import {pause} from '../src/server/connect/found.ts';
import {PAGES} from './fake-answers.ts';

/**
 * 가짜 웹. 검사용 서버는 바깥으로 나가지 않는다.
 * TEMP의 web.json으로 자료처의 사정을 바꾸고({busy, none, total}. total은 자료처가 알려 주는 전체 개수), 나간 요청의 주소를 web.txt에 남긴다.
 */
const temp = process.env.TEMP!, MEDIA = path.join(import.meta.dirname, '../docs/design/media');
const photos = fs.readdirSync(MEDIA).filter((f) => f.endsWith('.jpg'));
const mode = () => { try { return JSON.parse(fs.readFileSync(path.join(temp, 'web.json'), 'utf8')) as {busy?: string[]; none?: string[]; delay?: number; total?: Record<string, number>}; } catch { return {}; } };
const reply = (type: string, body: string | Buffer, status = 200) => ({status, location: null, type, bytes: Buffer.from(body)});
const json = (data: unknown) => reply('application/json', JSON.stringify(data));
/** 검사가 TEMP에 만들어 둔 큰 클립. 없으면 800픽셀짜리다 */
const clip = () => fs.readFileSync([path.join(temp, 'clip.mp4'), path.join(import.meta.dirname, '../src/web/sample/clip-launch.mp4')].find((f) => fs.existsSync(f))!);
const image = (n: number) => fs.readFileSync(path.join(MEDIA, photos[n % photos.length]!));

export function useFakeWeb() {
  pause.wait = (ms, signal) => new Promise((done) => { signal?.throwIfAborted(); setTimeout(done, Math.min(ms, 5)); });
  network.open = async (url, _limits, signal) => {
    fs.appendFileSync(path.join(temp, 'web.txt'), `${url.hostname}${url.pathname}\n`);
    const {busy = [], none = [], delay = 0, total = {}} = mode(), host = url.hostname, words = url.searchParams.get('gsrsearch') ?? url.searchParams.get('q') ?? '';
    // 끝에 숫자가 있는 검색어는 저마다 다른 사진이 나온다
    const later = Number(url.searchParams.get('gsroffset') ?? 0) > 0 || Number(url.searchParams.get('page') ?? 1) > 1, skip = Number(/(\d+)(?: filetype.*)?$/.exec(words)?.[1] ?? 0) * 6 * Number(/ suit | Young /.test(words)) + (later ? 200 : 0);
    const at = (name: string) => none.includes(name) ? [] : Array.from({length: 6}, (_, i) => i + skip);
    if (delay) await new Promise((done) => setTimeout(done, delay));
    signal.throwIfAborted();
    const page = PAGES.find((p) => p.url === url.href);
    if (page) return reply('text/html; charset=utf-8', `<html><head><title>${page.title}</title><script>var a = "<p>숨은 글</p>"</script></head><body><nav>메뉴</nav><article>${page.text.map((t) => `<p>${t}</p>`).join('')}</article></body></html>`);
    if (host === 'commons.wikimedia.org') {
      if (busy.includes('commons')) return json({error: {code: 'cirrussearch-too-busy-error'}});
      return json({query: {...(url.searchParams.get('gsrinfo') === 'totalhits' && total.commons !== undefined && {searchinfo: {totalhits: total.commons}}), pages: at('commons').map((i) => ({pageid: 100 + i, title: `File:Photo ${i}.jpg`, index: i, imageinfo: [{
        url: `https://upload.wikimedia.org/a/${i}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:Photo_${i}.jpg`, thumburl: `https://upload.wikimedia.org/thumb/a/${i}.jpg/500px-${i}.jpg`, width: 3000, height: 2400, mime: 'image/jpeg',
        extmetadata: {ObjectName: {value: `존 영 사진 ${i}`}, ImageDescription: {value: '<b>John Young</b> before the flight'}, Artist: {value: 'NASA'}, LicenseShortName: {value: i % 6 === 1 ? 'CC BY-SA 4.0' : i % 6 === 2 ? 'CC BY-NC 2.0' : 'Public domain'}},
      }]}))}});
    }
    if (url.pathname.startsWith('/asset/')) return json({collection: {items: ['orig', 'large'].map((size) => ({href: `http://images-assets.nasa.gov/video/a/a~${size}.mp4`}))}});
    if (url.pathname.endsWith('.mp4')) return reply('video/mp4', clip());
    if (host === 'images-api.nasa.gov') return json({collection: {metadata: {total_hits: total.nasa}, items: at('nasa').map((i) => ({data: [{nasa_id: `S65-${i} a`, title: `Gemini ${i}`, media_type: i % 6 === 5 || url.searchParams.get('media_type') === 'video' ? 'video' : 'image', description: 'launch', date_created: '1965-03-23T00:00:00Z'}], links: [{href: `http://images-assets.nasa.gov/image/S65-${i} a/S65~large.jpg`, rel: 'alternate', render: 'image', width: 1920, height: 1500}, {href: `https://images-assets.nasa.gov/image/S65-${i} a/S65-${i}~small.jpg`, rel: 'alternate', render: 'image', width: 640, height: 500}]}))}});
    if (host === 'pixabay.com') {
      if (busy.includes('pixabay')) return reply('text/plain', 'API rate limit exceeded', 429);
      return json(url.pathname.includes('videos') ? {hits: []} : {total: (total.pixabay ?? 6) * 3, totalHits: total.pixabay, hits: at('pixabay').map((i) => ({id: i, pageURL: `https://pixabay.com/photos/${i}/`, tags: 'steak, breakfast', webformatURL: `https://pixabay.com/get/${20 + i}.jpg`, largeImageURL: `https://pixabay.com/get/l${i}.jpg`, imageWidth: 4000, imageHeight: 3000, user: 'someone'}))});
    }
    return reply('text/plain', 'not found', 404);
  };
  const api = network.open;
  network.open = async (url, limits, signal) => {
    const number = /(\d+)\D*\.jpg$/.exec(url.pathname)?.[1];
    if (number && ['upload.wikimedia.org', 'images-assets.nasa.gov', 'pixabay.com'].includes(url.hostname)) return reply('image/jpeg', image(Number(number) + (url.hostname.startsWith('images') ? 8 : 0)));
    return api(url, limits, signal);
  };
}

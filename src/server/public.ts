import fs from 'node:fs';
import path from 'node:path';
import {OPEN} from '../pages.ts';
import {EXAMPLE_ID} from '../example/where.ts';

/** 검색과 공유에 보이는 것 (docs/41 7-10). 사이트의 주소(SITE_URL)가 없으면 주소가 들어가는 것은 모두 빼고, 대신 지어내지 않는다 */
export const NAME = '영상 작업실';
const LINE = '출처를 확인하며 만드는 해설 영상', ABOUT = '주제를 적으면 AI가 조사하고 대본을 씁니다. 실제 사진과 영상을 찾아 대사마다 출처를 남깁니다. 로그인하지 않고 예시를 볼 수 있습니다.';
/** 공유 그림. 1200×630이고 src/web/public에 둔다. 없으면 그림 없이 글만 보낸다 */
const SHARE = ['share.jpg', 'share.png'];

const safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 처음 보내는 화면의 글에 제목과 공유 정보를 넣는다. 검색에 여는 화면에만 넣고, 회원의 화면에는 이름만 둔다 */
export function withCard(html: string, at: string, {name, url, dist}: {name: string | null; url: URL | null; dist: string}) {
  const site = name ?? NAME;
  if (!Object.hasOwn(OPEN, at)) return html.replace(/<title>.*?<\/title>/, () => `<title>${safe(site)}</title>`);
  const title = OPEN[at] ? `${OPEN[at]} - ${site}` : `${site}, ${LINE}`, image = SHARE.find((f) => fs.existsSync(path.join(dist, f)));
  const tags: [kind: 'name' | 'property', name: string, value: string][] = [
    ['name', 'description', ABOUT], ['property', 'og:type', 'website'], ['property', 'og:locale', 'ko_KR'], ['property', 'og:site_name', site], ['property', 'og:title', title], ['property', 'og:description', ABOUT],
    ...(url ? [['property', 'og:url', `${url.origin}${at}`] as ['property', string, string]] : []),
    ...(url && image ? [['property', 'og:image', `${url.origin}/${image}`], ['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630']] as ['property', string, string][] : []),
    ['name', 'twitter:card', url && image ? 'summary_large_image' : 'summary'],
  ];
  return html.replace(/<title>.*?<\/title>/, () => [`<title>${safe(title)}</title>`, ...tags.map(([kind, key, value]) => `<meta ${kind}="${key}" content="${safe(value)}">`), ...(url ? [`<link rel="canonical" href="${safe(`${url.origin}${at}`)}">`] : [])].join('\n'));
}

/** 화면을 그리는 데 필요한 것만 열어 준다. 막을 화면은 여기가 아니라 답의 머리말(x-robots-tag)로 막는다. 여기서 막으면 그 머리말을 읽지 못한다 */
export const robots = (url: URL | null) => (url
  ? ['User-agent: *', 'Allow: /api/login', 'Allow: /api/about', `Allow: /api/projects/${EXAMPLE_ID}`, `Allow: /api/media/${EXAMPLE_ID}/`, 'Disallow: /api/', '', `Sitemap: ${url.origin}/sitemap.xml`]
  : ['User-agent: *', 'Disallow: /']).join('\n') + '\n';
export const sitemap = (url: URL) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.keys(OPEN).map((at) => `  <url><loc>${safe(`${url.origin}${at}`)}</loc></url>`).join('\n')}\n</urlset>\n`;

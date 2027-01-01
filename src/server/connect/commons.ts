import {z} from 'zod';
import {usableOf} from '../../brief.ts';
import {Busy, getJson, type Found, type Page, type Want} from './found.ts';
import {plainText} from './page.ts';

const Meta = z.object({value: z.union([z.string(), z.number()]).transform(String)}).optional();
const Info = z.object({
  url: z.string(), descriptionurl: z.string(), thumburl: z.string().optional(), width: z.number(), height: z.number(), duration: z.number().optional(), mime: z.string(),
  extmetadata: z.object({ObjectName: Meta, ImageDescription: Meta, DateTimeOriginal: Meta, Artist: Meta, LicenseShortName: Meta}).optional(),
});
const Answer = z.object({
  error: z.object({code: z.string()}).optional(),
  query: z.object({searchinfo: z.object({totalhits: z.number().optional()}).optional(), pages: z.array(z.object({pageid: z.number(), title: z.string(), index: z.number(), imageinfo: z.array(z.unknown()).optional()})).default([])}).optional(),
});

/** 위키미디어가 미리 만들어 두는 그림의 폭 */
const WIDTHS = [1920, 1280, 960, 500];

/** 이용 조건 → 쓰는 법. 바꿔 쓰거나 돈을 버는 데 쓸 수 없는 것은 뺀다(null). 같은 조건으로 공개해야 하는 것은 묻는다 */
export function useOf(license: string): 'ok' | 'credit' | 'ask' | null {
  if (/\b(NC|ND)\b/i.test(license)) return null;
  if (/^(public domain|pd\b|cc0|no restrictions)/i.test(license)) return 'ok';
  if (/^cc[ -]by(?![ -]sa)/i.test(license)) return 'credit';
  return 'ask';
}

export async function searchCommons(q: string, {page, kind}: Want, signal?: AbortSignal): Promise<Page> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrnamespace: '6', gsrlimit: '12', gsrinfo: 'totalhits', gsroffset: String((page - 1) * 12), gsrsearch: `${q} filetype:${{photo: 'bitmap|drawing', clip: 'video', any: 'bitmap|drawing|video'}[kind]}`,
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '500', iiextmetadatafilter: 'ObjectName|ImageDescription|DateTimeOriginal|Artist|LicenseShortName',
  }).toString();
  const answer = Answer.parse(await getJson(url, signal));
  // 바쁘면 HTTP 200에 오류를 담아 보낸다
  if (answer.error) throw new Busy();
  const pages = answer.query?.pages ?? [], items = pages.sort((a, b) => a.index - b.index).flatMap((page): Found[] => {
    const parsed = Info.safeParse(page.imageinfo?.[0]);
    if (!parsed.success || !parsed.data.thumburl) return [];
    const info = parsed.data, thumb = parsed.data.thumburl, clip = info.mime.startsWith('video/'), meta = (name: keyof NonNullable<typeof info.extmetadata>) => plainText(info.extmetadata?.[name]?.value ?? '').replace(/\s*(date|label) QS:.*/s, '');
    if (!clip && !/^image\/(jpeg|png|tiff|svg\+xml|webp)$/.test(info.mime)) return [];
    const license = meta('LicenseShortName') || '이용 조건 모름', use = useOf(license), author = meta('Artist').slice(0, 120) || null;
    if (!use) return [];
    const wide = WIDTHS.find((w) => w < info.width) ?? 500, name = page.title.replace(/^File:/, '').replace(/\.\w+$/, '');
    const plain = /^image\/(jpeg|png)$/.test(info.mime) && info.width <= WIDTHS[0]!;
    return [{
      source: 'commons', source_id: String(page.pageid), kind: clip ? 'clip' : 'photo', title: (meta('ObjectName') || name).slice(0, 200), description: meta('ImageDescription').slice(0, 1000), date: meta('DateTimeOriginal').slice(0, 60) || null,
      author, page_url: info.descriptionurl, license, use, credit: [author ?? '작가 모름', 'Wikimedia Commons', license].join(', '),
      thumb_url: thumb, file_url: clip || plain ? info.url : thumb.replace(/\/((?:[a-z]+-)?(?:page\d+-)?)500px-(?=[^/]*$)/, `/$1${wide}px-`),
      width: info.width, height: info.height, seconds: clip && info.duration ? info.duration : null,
    }];
  });
  return {items, total: usableOf(answer.query?.searchinfo?.totalhits, pages.length, items.length)};
}

/**
 * 실제 인물과 사건을 AI로 만들지 않게 가리는 규칙. 화면과 서버가 함께 쓴다.
 * 이름은 장면마다 적어 둔 people에서만 온다. 거기에 없는 사람, 별명, 생김새로 돌려 말한 것은 알아보지 못한다 (docs/06)
 */

const LETTER = '[\\p{L}\\p{N}]', LATIN = '[\\p{Script=Latin}]', GAP = '[\\s·.,\'’-]*';
/** 이름 뒤에 붙는 직함. 두 글자가 넘는 것은 이름의 일부로 적혀 있어도 떼고 본다 */
const TITLES = '우주비행사|비행사|조종사|대통령|사령관|부통령|선장|총리|박사|교수|장군|대장|대령|중령|소령|대위|중위|소위|회장|사장|대표|감독|의원|장관|여사|대왕|여왕|황제|왕비|공주|왕자|선수|기자|작가|화가|판사|검사|형사|신부|목사|수녀|교황';
const JOSA = '이라는|이었다|이었던|에게서|입니다|이라|라는|이란|였다|였던|이다|이며|에게|한테|께서|이랑|하고|으로|이나|처럼|같이|보다|부터|까지|마저|조차|밖에|이|가|은|는|을|를|의|에|께|와|과|랑|도|만|로|나|라|란|인|들';
/** 이름 뒤에는 직함과 조사만 올 수 있다. "유리창", "세종시", "이상한"은 이름이 아니다 */
const TAIL = `(?:\\s*(?:${TITLES}|씨|님|군|양|왕))?(?:${JOSA}){0,3}(?!${LETTER})`;
/** 한 글자 성이나 이름이 흔한 꾸미는 말이면 직함이 붙어도 보지 않는다. "이 선수", "한 작가" */
const PLAIN = '한이그저두세네';
/** 문장의 첫머리에서는 보통 낱말도 대문자로 쓴다. 이런 이름은 문장 가운데에 대문자로 있을 때만 그 사람으로 본다 */
const COMMON = new Set('young jobs gates king queen bush ford brown white black green gray grey rose may april june grace will bill mark frank grant wood woods stone hill rice page cook fox wolf bell cash church price park banks rivers waters field fields west north hope faith joy dawn summer winter art rich jack baker carter cooper fisher hunter mason miller porter smith taylor turner walker weaver wright snow frost flowers moon star sun day knight bishop pace house marsh pike pine reed rock sand sands swift sharp short small long little love lane'.split(' '));
const LATIN_TITLES = new Set('king queen emperor empress president captain saint great the sir lord lady pope prince princess doctor general admiral junior senior'.split(' '));
/** 한국 사람의 이름을 로마자로 적은 것. 성만으로는 누구인지 알 수 없고 "Sun", "Park"처럼 다른 낱말과 겹쳐 전체 이름으로만 본다 */
const KOREAN = new Set('kim lee yi rhee park pak choi choe jung jeong chung kang cho jo yoon yun jang chang lim im han oh seo suh shin kwon hwang ahn an song jeon hong yu yoo ko moon yang son bae baek heo nam shim roh noh'.split(' '));

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hangul = (t: string) => /[가-힣]/.test(t);
const joined = (tokens: string[]) => tokens.map(escape).join(GAP);

function hangulForms(name: string): RegExp[] {
  const tokens = name.split(/[\s·]+/).filter((t) => t && !/\d/.test(t)), title = new RegExp(`^(?:${TITLES})$`), end = new RegExp(`^(.{2,})(?:${TITLES})$`), at = tokens.findLastIndex((t) => title.test(t));
  // "영국 여왕 엘리자베스"는 엘리자베스, "세종 대왕"과 "세종대왕"은 세종이다
  const after = tokens.slice(at + 1), own = (at < 0 ? tokens : after.length ? after : tokens.slice(0, at)).map((t) => end.exec(t)?.[1] ?? t), whole = [tokens, own].filter((t) => t.join('').length > 1);
  const alone = own.length < 2 ? [] : own.filter((t) => t.length > 1 && !title.test(t)), short = own.length < 2 ? [] : own.filter((t) => t.length === 1 && !PLAIN.includes(t)).map(escape);
  return [
    ...whole.map((t) => new RegExp(`(?<!${LETTER})${joined(t)}${TAIL}`, 'u')),
    // "두 마리"는 세는 말이다
    ...alone.map((t) => new RegExp(`(?<!${LETTER})${t === '마리' ? '(?<!(?:\\d|한|두|세|네|몇|섯|곱|덟|홉|열|여러)\\s*)' : ''}${escape(t)}${TAIL}`, 'u')),
    ...short.flatMap((t) => [new RegExp(`(?<!${LETTER})${t}\\s*(?:${TITLES}|씨)(?:${JOSA}){0,3}(?!${LETTER})`, 'u'), new RegExp(`(?<!${LETTER})(?:${TITLES})\\s+${t}(?:${JOSA}){0,3}(?!${LETTER})`, 'u')]),
  ];
}
function latinForms(name: string): RegExp[] {
  const tokens = name.split(/[\s.]+/).filter(Boolean), korean = /-\p{Ll}/u.test(name) || tokens.some((t) => KOREAN.has(t.toLowerCase()));
  const alone = korean || tokens.length < 2 ? [] : tokens.filter((t) => /^\p{Lu}/u.test(t) && t.length > 2 && !LATIN_TITLES.has(t.toLowerCase()));
  return [
    ...(tokens.join('').length > 1 ? [new RegExp(`(?<!${LATIN})${joined(tokens.flatMap((t) => t.split('-')))}(?!${LATIN})`, 'iu')] : []),
    ...alone.map((t) => new RegExp(`${COMMON.has(t.toLowerCase()) ? '(?<=[^\\s.!?:;"“][ \\t]+)' : `(?<!${LATIN})`}(?:${escape(t)}|${escape(t.toUpperCase())})(?!${LATIN})`, 'u')),
  ];
}
/** "존 영(John Young)"에서 화면에 보일 이름과 적힌 이름 모두 */
const namesOf = (person: string) => person.split(/[()（）/]/).map((t) => t.trim()).filter(Boolean);
/** 대본에 나오는 실제 인물 가운데 글에 들어 있는 사람. 우리말과 영어의 전체 이름, 외국인의 성이나 이름만 쓴 것까지 본다 */
export function peopleIn(text: string, scenes: {people: string[]}[]): string[] {
  const all = text.normalize('NFC');
  return [...new Set(scenes.flatMap((s) => s.people).map((p) => p.normalize('NFC')))].filter((p) => namesOf(p).some((n) => (hangul(n) ? hangulForms(n) : latinForms(n)).some((form) => form.test(all)))).map((p) => namesOf(p)[0]!);
}
/** 이 영상에 나오는 사람을 찾을 곳. 롱폼에서 만든 쇼츠는 옮기지 않은 장면의 사람도 알아본다 */
export const castOf = <T extends {people: string[]}>({origin}: {origin: {people: string[]} | null}, scenes: T[]): {people: string[]}[] => (origin?.people.length ? [...scenes, {people: origin.people}] : scenes);
/** 우리말로만 적혀 영어 주문 글에서 알아볼 수 없는 이름 */
export const onlyHangul = (person: string) => hangul(person) && !new RegExp(LATIN, 'u').test(person);

/* ───────── 실제 기록처럼 꾸미는 말 ───────── */

const PHOTO = '(?:photo\\w*|footage|film|video|picture\\w*|image\\w*)';
const RECORD = `기록\\s*(?:사진|영상|필름)|보도\\s*(?:사진|영상|화면)|뉴스\\s*(?:사진|영상|화면)|당시(?:에|의)?\\s*(?:실제로\\s*)?(?:촬영|찍은|사진|영상)|CCTV\\s*(?:화면|영상|사진|footage)|(?:archiv(?:al|e)|news|press|historical|surveillance)\\s+${PHOTO}`;
const REAL = `(?:실제|진짜)\\s*(?:사진|영상|필름|화면)|(?:real|actual|authentic|genuine|documentary)\\s+${PHOTO}`;
/** 빼 달라는 말과 아니라는 말은 꾸미는 것이 아니다 */
const NOT_BEFORE = '(?<!\\b(?:not|no|never|without|avoid)\\b[^\\n.]{0,30})', NOT_AFTER = '(?!(?:으로|로|이|가|은|는|을|를|처럼|같은|같이|도)?\\s*(?:보이지|만들지|넣지|아니|않|말고|빼|제외|없이))';
/** 실제 기록으로 믿게 꾸미는 말. "실제 사진처럼"은 물건이나 풍경에서는 질감을 말할 뿐이라 실제 인물이나 사건의 장면에서만 본다 */
export function fakeIn(text: string, real: boolean): string | null {
  const own = text.split('\n').filter((l) => !/^\s*(?:넣지 않을 것|Avoid)\s*:/i.test(l)).join('\n');
  return new RegExp(`${NOT_BEFORE}(?:${real ? `${RECORD}|${REAL}` : RECORD})${NOT_AFTER}`, 'i').exec(own)?.[0] ?? null;
}

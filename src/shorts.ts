import {letters, madeUp} from './ai/checks.ts';
import {LIMITS} from './look.ts';
import type {Media, Scenes, Script} from './schema.ts';

/** 완성한 롱폼에서 쇼츠로 만들 구간의 규칙. 화면과 서버가 함께 쓴다. 저장하지 않고 AI도 부르지 않는다 */

type Timed = {id: string; start: number; seconds: number};
export type Range = {from: string; to: string};
/** 첫 문장이나 끝 문장을 대신할 글 */
export type NewLine = Pick<Script['lines'][number], 'text' | 'kind' | 'source_ids'>;

/** 구간의 문장 번호(0부터)와 길이. 없는 문장이거나 순서가 뒤바뀌었으면 null */
export function spanOf(lines: Timed[], {from, to}: Range) {
  const first = lines.findIndex((l) => l.id === from), last = lines.findIndex((l) => l.id === to);
  if (first < 0 || last < first) return null;
  const start = lines[first]!.start, end = lines[last]!.start + lines[last]!.seconds;
  return {first, last, count: last - first + 1, start, end, seconds: end - start};
}
/** 구간의 문장 번호들 */
export const idsIn = (lines: {id: string}[], {from, to}: Range) => { const first = lines.findIndex((l) => l.id === from), last = lines.findIndex((l) => l.id === to); return first < 0 || last < first ? [] : lines.slice(first, last + 1).map((l) => l.id); };
/** 아직 읽지 않은 글의 길이. 이 영상의 목소리가 읽은 속도로 어림한다 */
export function guessSeconds(text: string, said: {text: string; seconds: number}[]) {
  const time = said.reduce((n, l) => n + l.seconds, 0), all = said.reduce((n, l) => n + letters(l.text), 0);
  return time > 0 && all > 0 ? Math.max(1, (letters(text) * time) / all) : 1;
}
/** 겹치는 문장이 짧은 쪽의 몇 배인가(0~1) */
export function overlap(a: string[], b: string[]) { const both = a.filter((x) => b.includes(x)).length; return both / Math.max(1, Math.min(a.length, b.length)); }

/* ───────── 알릴 것 ───────── */

export type Warning = {level: 'stop' | 'ask' | 'note'; title: string; text: string};
/** 1분이 넘는 쇼츠에 음악이 있으면 저작권 주장 때문에 차단될 수 있다 (docs/09 8장) */
export const claimWarning = (seconds: number, music: boolean): Warning[] => (music && seconds > LIMITS.shortsClaim
  ? [{level: 'ask', title: '음악의 저작권 주장을 주의해 주세요', text: `${LIMITS.shortsClaim}초를 넘는 쇼츠에 음악의 저작권 주장이 걸리면 유튜브가 전 세계에서 차단합니다. ${LIMITS.shortsClaim}초 안으로 줄이거나 음악을 빼면 안전합니다.`}] : []);
const minute = (seconds: number) => (seconds % 60 ? `${seconds}초` : `${seconds / 60}분`);
/** 구간을 고르는 동안 알릴 것. stop이면 만들 수 없다. made는 이 롱폼에서 이미 만든 쇼츠다 */
export function warningsOf({seconds, music, lines, made}: {seconds: number; music: boolean; lines: string[]; made: {title: string; lines: string[]}[]}): Warning[] {
  const [least, most] = LIMITS.shorts, same = made.find((m) => overlap(m.lines, lines) >= 0.5), out: Warning[] = [];
  if (seconds > LIMITS.shortsMost) out.push({level: 'stop', title: `쇼츠는 ${minute(LIMITS.shortsMost)}까지 올릴 수 있습니다`, text: '문장을 빼서 줄여 주세요.'});
  else if (Math.round(seconds) > most) out.push({level: 'note', title: `권장 길이 ${least}~${most}초보다 깁니다`, text: `이대로 만들 수 있습니다. 쇼츠는 ${minute(LIMITS.shortsMost)}까지 됩니다.`});
  else if (Math.round(seconds) < least) out.push({level: 'note', title: `권장 길이 ${least}~${most}초보다 짧습니다`, text: '이대로 만들 수 있습니다. 이야기가 끝까지 전달되는지 확인해 주세요.'});
  if (seconds <= LIMITS.shortsMost) out.push(...claimWarning(seconds, music));
  if (same) out.push({level: 'ask', title: '이미 만든 쇼츠와 절반 이상 겹칩니다', text: `“${same.title}”과 비슷합니다. 거의 같은 영상을 여러 개 올리면 수익 심사에서 중복 콘텐츠로 볼 수 있습니다.`});
  else if (made.length >= LIMITS.shortsCount) out.push({level: 'ask', title: `이 영상으로 만든 쇼츠가 ${made.length}개 있습니다`, text: `비슷한 쇼츠가 많으면 수익 심사에서 중복 콘텐츠로 볼 수 있습니다. 영상 하나에 ${LIMITS.shortsCount}개까지를 권합니다.`});
  // 길이 안내는 급하지 않아 맨 뒤에 둔다
  return out.sort((a, b) => Number(a.level === 'note') - Number(b.level === 'note'));
}

/* ───────── 끊긴 말 ───────── */

export type Loose = {id: string; words: string; why: string};
/** "앞에서 말한"처럼 지나간 이야기를 가리키는 말. "집 앞에서"나 "두 시간 앞서"는 아니다 */
const BACK = /(?:(?:앞에서|위에서|방금|아까|조금 전에?)\s*(?:말|본|봤|나온|나왔|이야기|얘기|소개|설명|살펴|언급)[가-힣]*|(?:^|[.?!]\s*)앞서\s+[가-힣]+)/;
/** 앞 문장이 있어야 누구인지, 무엇인지 아는 말 */
const POINT = /(?:^|[\s"'“‘])((?:그녀|그들|이들|이것|그것|이때|그때|그곳|이곳|그날)[가-힣]*|그(?:는|가|의|를|도|에게)|이는|(?:이|그)런|(?:이|그)렇게|(?:이|그) [가-힣]+|이듬해[가-힣]*|다음 날[가-힣]*|(?:당시|이후)[가-힣]*)(?=[\s,.?!]|$)/;
const LINK = /^(?:그런데|근데|그래서|하지만|그러나|그리고|그러자|그러니까|따라서|그럼에도|반면에?|반대로|게다가|또한|또|결국|덕분에)(?=[\s,])/;
const AHEAD = /(?:잠시 (?:뒤|후)|이제부터|다음으로|뒤에서 (?:다시|자세히)|곧 (?:알게|보게|나옵|나올))[가-힣]*/;
/**
 * 앞뒤가 잘려 뜻을 알 수 없게 되었을 수 있는 말. 가리키는 것이 구간 안에 있는지는 알 수 없어, 앞이 잘린 첫 문장과 첫 문장을 새로 쓴 때의 둘째 문장만 본다.
 * 지나간 이야기를 가리키는 말은 어느 문장에서든 찾는다
 */
export function looseIn(lines: {id: string; text: string}[], /** 첫 문장을 새로 썼다 */ replaced = false): Loose[] {
  return lines.flatMap(({id, text}, i): Loose[] => {
    const said = text.trim(), back = BACK.exec(said)?.[0].replace(/^[.?!]\s*/, ''), near = i === 0 || (i === 1 && replaced), link = i === 0 ? LINK.exec(said)?.[0] : undefined, point = near ? POINT.exec(said)?.[1] : undefined, last = i === lines.length - 1;
    const ahead = last ? AHEAD.exec(said)?.[0] : undefined;
    if (back) return [{id, words: back, why: '앞에서 한 이야기가 쇼츠에는 없을 수 있습니다'}];
    if (link) return [{id, words: link, why: '앞 문장이 없어 이어지지 않습니다'}];
    if (point) return [{id, words: point, why: '무엇을 가리키는지 알 수 없을 수 있습니다'}];
    if (ahead) return [{id, words: ahead, why: '뒤의 이야기가 쇼츠에는 없습니다'}];
    return last && said.endsWith('?') ? [{id, words: said.split(/\s+/).at(-1)!, why: '질문으로 끝나 답이 쇼츠에 없을 수 있습니다'}] : [];
  });
}

/* ───────── 새 문장의 근거 ───────── */

type Card = {id: string; claim: string; quote: string; quote_ko: string | null};
/**
 * 원래 문장 대신 들어갈 줄. 대본 화면에서 고칠 때와 같이 숫자나 근거가 있으면 사실이고, 사실이던 문장의 자리에 온 것도 사실로 둔다.
 * AI가 "이음말"이나 "의견"이라고 적었다고 확인을 건너뛰지 않는다. 근거를 따로 대지 않았으면 원래 문장의 것을 물려받는다
 */
export function replaced(was: {kind: Script['lines'][number]['kind']; source_ids: string[]}, {text, kind, source_ids}: NewLine): NewLine {
  const fact = kind === 'fact' || /\d/.test(text) || source_ids.length > 0 || was.kind === 'fact';
  return {text: text.replace(/\s+/g, ' ').trim(), kind: fact ? 'fact' : kind, source_ids: fact && !source_ids.length ? was.source_ids : source_ids};
}
/** 원본의 문장과 근거 안에서만 쓴 글인가. 아니면 무엇이 문제인지 적는다. 있으면 쓰지 않는다 */
export function groundless({text, kind, source_ids}: NewLine, said: string[], cards: Card[]): string[] {
  const own = cards.filter((c) => source_ids.includes(c.id)), known = [...said, ...own.flatMap((c) => [c.claim, c.quote, c.quote_ko ?? ''])].join('\n');
  return [
    ...(!text.trim() ? ['빈 문장이다'] : []), ...(text.trim().length > LIMITS.caption ? ['문장이 너무 길다'] : []),
    ...((kind === 'fact' || /\d/.test(text)) && !own.length ? [`사실인데 원본의 근거가 없다: ${text}`] : []),
    ...madeUp(text, known).map((n) => `원본의 문장과 근거에 없는 숫자 "${n}": ${text}`),
  ];
}

/* ───────── 세로 화면 ───────── */

/** 여럿이 나란히 있거나 글자가 있어 가운데만 남기면 뜻이 달라지는 자료 */
const WIDE = /나란히|(?:두|세|네) (?:사람|명)|여러 (?:사람|명)|사람들|일행|승무원들|단체|무리|행렬|줄지어|줄을 서|전경|전체 모습|파노라마|양쪽|양옆|지도|도표|표지판|간판|글자|글씨|문서|신문|포스터|설계도|도면|제목이 적힌|\b(?:group|crew|team|crowd|panorama|panoramic|diagram|map|poster|newspaper|document|chart|drawing|blueprint|side by side)\b/i;
/** 세로로 채울 때 남는 가로의 비율 */
export const shownWidth = ({width, height}: {width: number; height: number}) => Math.min(1, (9 / 16) / (width / height));
/**
 * 세로로 자르면 중요한 부분이 잘릴 만한 자료인가. 그런 까닭이 있으면 글로 돌려준다.
 * 자료를 고를 때 AI가 적어 둔 것(보일 자리, 화면에 보인 것)만 보고 새로 묻지 않는다. 그려서 만드는 지도, 문서, 숫자는 세로 자리에 맞게 다시 그려져 잘리지 않는다
 */
export function cropRisk(m: Pick<Media['media'][number], 'id' | 'drawn' | 'width' | 'height' | 'title'> | undefined, s: Pick<Scenes['scenes'][number], 'focus' | 'shows' | 'candidates'>): string | null {
  if (!m || m.drawn) return null;
  const width = shownWidth(m), part = `세로 화면에는 이 자료의 가로 ${Math.round(width * 100)}%만 보입니다`;
  // 세로 사진과 정사각형에 가까운 것은 가운데가 남는다
  if (width >= 0.55) return null;
  if (WIDE.test([s.shows, m.title, s.candidates.find((c) => c.media === m.id)?.sees ?? ''].join(' '))) return `${part}. 옆 사람이나 글자가 잘리지 않는지 확인해 주세요`;
  if (!s.focus) return `${part}. 보일 자리를 정하지 않은 자료라 중요한 부분이 잘릴 수 있습니다`;
  return width < 0.25 ? `${part}. 옆으로 긴 자료라 중요한 부분이 잘릴 수 있습니다` : null;
}

/* ───────── 바뀐 문장의 장면 ───────── */

/** 새 문장을 앞의 장면 수에 맞춰 어절 사이에서 나눈다. 이어 붙이면 문장과 같다. 어절이 모자라면 장면이 준다 */
export function shareWords(text: string, before: string[]): string[] {
  const words = text.trim().split(/\s+/), n = Math.min(before.length, words.length), old = before.slice(0, n).map((t) => Math.max(1, letters(t))), sum = old.reduce((a, b) => a + b, 0), all = letters(text), out: string[][] = Array.from({length: n}, () => []);
  let used = 0, at = 0, edge = old[0]! / sum;
  words.forEach((word, i) => {
    // 남은 장면마다 어절이 하나는 있어야 한다
    const left = words.length - i, need = n - at - 1;
    if (at < n - 1 && out[at]!.length && ((used + letters(word) / 2) / all > edge || left <= need)) { at++; edge += old[at]! / sum; }
    out[at]!.push(word);
    used += letters(word);
  });
  return out.map((w, i) => w.join(' ') + (i < n - 1 ? ' ' : ''));
}

/** 유튜브 챕터. 구간의 이름과 시작 시각을 설명 글에 적으면 유튜브가 영상을 나눠 보여 준다. 화면과 서버가 함께 쓴다 */

/** 유튜브가 챕터로 읽는 조건: 00:00부터, 3개 이상, 차례대로, 하나가 10초 이상. https://support.google.com/youtube/answer/9884579 */
export const CHAPTER = {least: 3, seconds: 10, most: 3000} as const;
export type ChapterRow = {start: number; name: string};

/** 00:00, 한 시간이 넘으면 1:00:00 */
export function chapterTime(seconds: number) {
  const s = Math.floor(seconds), two = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${two(Math.floor(s / 60))}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
const TIME = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?=\s|$)/;
/** 적힌 글에서 시각이 있는 줄만 읽는다 */
const readRows = (text: string): ChapterRow[] => text.split('\n').flatMap((line) => { const m = TIME.exec(line.trim()); return m ? [{start: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), name: line.trim().slice(m[0].length).trim()}] : []; });

/** 유튜브가 챕터로 읽지 못하는 까닭. 읽을 수 있으면 null */
export function chapterTrouble(text: string, total: number): string | null {
  const lines = text.split('\n').filter((l) => l.trim()), rows = readRows(text);
  if (rows.length < lines.length) return '줄마다 “00:00 이름”처럼 시각을 먼저 적어 주세요';
  if (rows.some((r) => !r.name)) return '이름이 없는 줄이 있습니다';
  if (rows.length < CHAPTER.least) return `챕터가 ${CHAPTER.least}개 이상이어야 합니다`;
  if (rows[0]!.start !== 0) return '첫 줄은 00:00이어야 합니다';
  const short = rows.findIndex((r, i) => (rows[i + 1]?.start ?? total) - r.start < CHAPTER.seconds);
  return short < 0 ? null : `${short + 1}번째 챕터가 ${CHAPTER.seconds}초보다 짧거나 시각의 차례가 맞지 않습니다`;
}

/** 설명 글에 넣을 챕터. 유튜브가 읽지 못할 글은 넣지 않는다 */
export const chapterText = (own: {text: string} | null, auto: {text: string}, total: number) => { const text = (own ?? auto).text.trim(); return chapterTrouble(text, total) ? '' : text; };

/** 이어진 문장을 구간으로 묶어 챕터로 적는다. times는 그 시각의 표시라, 뒤에 대사나 음성이 바뀌었는지 안다 */
export function chaptersOf(lines: {section: string; start: number}[], nameOf: (section: string) => string | undefined, total: number): {text: string; times: string} {
  const rows = lines.flatMap(({section, start}, i): ChapterRow[] => (i && lines[i - 1]!.section === section ? [] : [{start: i ? Math.floor(start) : 0, name: (nameOf(section) ?? '').replace(/\s+/g, ' ').trim()}]));
  const text = rows.map((r) => `${chapterTime(r.start)} ${r.name}`).join('\n');
  return {text: chapterTrouble(text, total) ? '' : text, times: [...rows.map((r) => r.start), Math.floor(total)].join(' ')};
}

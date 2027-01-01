/** 유튜브 주소 읽기. 화면과 서버가 함께 쓴다. 영상을 내려받지 않고 번호만 꺼낸다 */

/** 볼 길이(분). 길수록 무료 한도를 더 쓴다 */
export const WATCH = [3, 5, 10] as const;
export const LESSONS = {opening: '도입', structure: '구성', pace: '장면 전환 속도', voice: '말투'} as const;
export type LessonPart = keyof typeof LESSONS;
export type Lesson = {part: LessonPart; text: string};

type Read = {id: string; url: string; short: boolean} | {no: {message: string; next: string}};
const no = (message: string, next: string): Read => ({no: {message, next}});
const ONE = '영상 하나를 열고 주소를 복사해 넣어 주세요.', ID = /^[\w-]{11}$/;
/** 글 속에서 주소로 보이는 것만 떼어 낸다. 공유하면 제목이 앞에 붙기도 하고, 주소 바로 뒤에 글을 이어 적기도 한다 */
const PIECE = /https?:\/\/[^\s<>"'()[\]{}\u0080-\uffff]+|(?<![\w@./:%=-])(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"'()[\]{}\u0080-\uffff]+/gi;
const piecesOf = (text: string) => (text.match(PIECE) ?? []).map((t) => t.replace(/[.,!?;:]+$/, ''));
/** 어디에서 왔든 번호만 꺼내 주소를 새로 만든다 */
export function readYoutube(text: string): Read {
  const whole = readOne(text.trim());
  if ('id' in whole && !/\s/.test(text.trim())) return whole;
  const all = piecesOf(text).map(readOne), found = all.filter((r) => 'id' in r), [first] = found;
  if (!first) return all.length === 1 ? all[0]! : whole;
  return found.every((r) => r.id === first.id) ? first : no('영상 주소가 여러 개입니다', '한 번에 영상 하나만 볼 수 있습니다. 주소를 하나만 남겨 주세요.');
}
/** 주소에 적힌 시작 시각(초). t=90, t=1m30s, start=90. 없으면 null */
export function startOf(text: string): number | null {
  for (const piece of [text.trim(), ...piecesOf(text)]) {
    if (!('id' in readOne(piece))) continue;
    const u = new URL(/^https?:\/\//i.test(piece) ? piece : `https://${piece}`), t = u.searchParams.get('t') ?? u.searchParams.get('start') ?? /^#t=(\w+)$/.exec(u.hash)?.[1] ?? '', m = /^(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(t);
    if (t && m) return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  }
  return null;
}
function readOne(body: string): Read {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(body) ? body : `https://${body}`); } catch { return no('유튜브 주소가 아닙니다', ONE); }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, ''), [first = '', second = ''] = u.pathname.split('/').filter(Boolean), v = u.searchParams.get('v') ?? '';
  if (!['youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host) || !/^https?:$/.test(u.protocol) || u.port || u.username) return no('유튜브 주소가 아닙니다', ONE);
  const id = host === 'youtu.be' ? first : ['shorts', 'live', 'embed', 'v'].includes(first) ? second : first === 'watch' ? v : '';
  if (ID.test(id) && id !== 'videoseries') return {id, url: `https://www.youtube.com/watch?v=${id}`, short: first === 'shorts'};
  if (first === 'playlist' || u.searchParams.has('list')) return no('재생목록 주소입니다', '재생목록은 볼 수 없습니다. 그 가운데 영상 하나를 열고 주소를 복사해 넣어 주세요.');
  if (first.startsWith('@') || ['channel', 'c', 'user'].includes(first)) return no('채널 주소입니다', ONE);
  return no('영상 주소를 찾을 수 없습니다', '주소가 중간에 잘렸을 수 있습니다. 공유 버튼으로 다시 복사해 주세요.');
}

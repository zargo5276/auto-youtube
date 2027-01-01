import {LIMITS, spotName, type Side} from './look.ts';
import {fakeIn, peopleIn} from './real.ts';
import type {Look, Scenes, Spot} from './schema.ts';

/** AI에게 화면을 만들어 달라고 할 때 보내는 "AI 이미지 주문 글". 화면에서 보고 고치는 글과 서버가 유료 AI에 보내는 글이 같은 함수에서 나온다 (docs/27 1-3, 6-6) */

type Scene = Scenes['scenes'][number];
export type Kind = 'image' | 'clip';
export const KIND: Record<Kind, string> = {image: '이미지', clip: '영상 클립'};
/** 앞말의 받침에 맞는 조사. pair는 받침이 있을 때와 없을 때의 차례다 */
export const withJosa = (word: string, [closed, open]: readonly [string, string]) => { const code = word.charCodeAt(word.length - 1) - 0xac00; return `${word}${code >= 0 && code < 11172 && code % 28 ? closed : open}`; };
export type Order = NonNullable<Scene['order']>;
export const NO_ORDER: Order = {wish: '', mood: true, image: null, clip: null};

/** 이용자가 밖에서 만들어 온 것의 도구. 그 밖은 직접 적는다 */
export const TOOLS = ['Gemini 앱', 'Google Flow', 'ChatGPT'] as const;
export const GEMINI_APP = 'https://gemini.google.com/app';
/** 화면과 출처에 적는 이름 */
export const madeName = (kind: string) => (kind === 'clip' ? 'AI로 만든 영상' : 'AI로 만든 이미지');

/** 영상 클립은 장면보다 짧으면 쓸 수 없다. 만드는 AI는 정해진 범위의 정수 초만 받는다 */
export const clipSeconds = (scene: number) => Math.min(LIMITS.madeClip[1], Math.max(LIMITS.madeClip[0], Math.ceil(scene + 0.2)));

/* ───────── 실제 인물과 사건 ───────── */

/** 실제 인물이나 사건을 말하는 장면. 가리는 칸이 없던 때의 장면은 실제 자료가 필요하다고 한 것을 모두 그렇게 본다 */
export const isReal = ({want, people, event}: Pick<Scene, 'want' | 'people' | 'event'>) => people.length > 0 || event === true || (event === null && want === 'real');
/** 실제 인물이나 사건 대신 보여 줄 것. 점 하나처럼 무엇인지 알 수 없는 글은 적지 않은 것으로 본다 */
export const insteadOf = (order: Scene['order']) => { const wish = order?.wish.trim() ?? ''; return (wish.match(/[가-힣A-Za-z]/g)?.length ?? 0) > 1 ? wish : ''; };
export type Block = {title: string; why: string};
/** 만들지 않는 주문이면 그 까닭. 화면은 버튼을 잠그고, 서버는 유료 AI에 보내기 전에 한 번 더 본다 */
export function blockOf(scene: Pick<Scene, 'want' | 'people' | 'event' | 'order'>, text: string, scenes: Pick<Scene, 'people'>[]): Block | null {
  const names = peopleIn(text, scenes), real = isReal(scene);
  if (names.length) return {title: `실제 인물(${names.slice(0, 3).join(', ')})은 AI로 만들지 않습니다`, why: '하지 않은 행동이나 다른 얼굴을 사실로 믿게 됩니다. 주문 글에서 이름을 빼고 물건, 장소, 상징으로 보여 주세요.'};
  if (real && !insteadOf(scene.order)) return {title: '실제 인물이나 사건을 말하는 장면입니다', why: 'AI로 그 순간을 사실처럼 만들지 않습니다. 실제 자료를 찾거나, 대신 보여 줄 물건이나 장소, 상징을 정해 주세요.'};
  const fake = fakeIn(text, real);
  if (fake) return {title: `“${fake}”처럼 실제 기록으로 보이게 만들지 않습니다`, why: '시청자가 진짜 사진이나 영상으로 믿게 됩니다. 주문 글에서 그 말을 빼 주세요.'};
  return null;
}

/* ───────── 주문 글 ───────── */

/** 영상은 만든 뒤에 템플릿의 색을 한 번 더 입힌다. 그래서 색을 다 정하지 않고 어울리는 바탕만 말한다 */
const TONE: Record<Look['tone'], [string, string]> = {
  film: ['채도가 낮은 차분한 필름 색', 'muted, slightly desaturated film color'], warm: ['따뜻하고 부드러운 색', 'warm, soft color'],
  mono: ['흑백으로 바꿔도 또렷한 명암', 'strong light and shadow that still reads in black and white'], none: ['자연스러운 색', 'natural color'],
};
const PLACE: Record<string, string> = {'위 왼쪽': 'upper left', '위 가운데': 'upper center', '위 오른쪽': 'upper right', '가운데 왼쪽': 'left', '한가운데': 'center', '가운데 오른쪽': 'right', '아래 왼쪽': 'lower left', '아래 가운데': 'lower center', '아래 오른쪽': 'lower right'};
export type About = {scene: Pick<Scene, 'want' | 'people' | 'event' | 'shows' | 'prefer' | 'avoid' | 'order' | 'look'>; /** 앞뒤 장면이 보여 주는 것 */ before: string | null; after: string | null; /** 세부 정하기의 말투와 분위기 */ mood: string | null; look: Look; side: Side; /** 장면의 길이(초) */ seconds: number};
export const captionSpot = ({scene, look, side}: Pick<About, 'scene' | 'look' | 'side'>): Spot | null => (scene.look?.hidden ? null : scene.look?.place[side] ?? look.caption.place[side]);

const line = (name: string, text: string | null | undefined | false) => (text && text.trim() ? `${name}: ${text.trim()}` : null);
/** 장면의 조건으로 바로 만든 글. AI를 부르지 않아 0원이다 */
export function autoOrder(kind: Kind, about: About): string {
  const {scene, before, after, mood, look, side, seconds} = about, order = scene.order ?? NO_ORDER, real = isReal(scene), wish = order.wish.trim(), spot = captionSpot(about), at = spot && spotName(spot, side), tone = TONE[look.tone], feel = order.mood ? mood : null;
  // 실제 인물이나 사건의 장면에서는 원래 보여 줄 것에 그 사람이 들어 있을 수 있어 옮기지 않는다
  const subject = real ? insteadOf(order) : [scene.shows, wish].filter(Boolean).join('. '), avoid = scene.avoid.join(', ');
  if (kind === 'image') return [
    line('보여 줄 것', subject),
    real ? '실제로 있었던 순간의 기록이 아니라 이야기를 돕는 상징적인 장면으로 만든다. 알아볼 수 있는 사람은 넣지 않는다.' : line('더 좋은 것', scene.prefer.join(', ')),
    line('화면', `${side === 'landscape' ? '16:9 가로' : '9:16 세로'} 한 장을 가득 채운다. 실제로 찍은 사진 같은 질감으로 만들고, 액자나 여백을 두지 않는다`),
    line('영상의 분위기', feel && `${feel} (말투를 뺀 사진의 느낌만)`), line('색', tone[0]),
    !real && line('앞 장면', before), !real && line('뒤 장면', after), !real && (before || after) ? '앞뒤 장면과 이어져 보이되 같은 구도를 되풀이하지 않는다.' : null,
    line('자막 자리', at && `${at === '직접 옮긴 자리' ? '화면의 한쪽' : at}에 자막이 놓인다. 그 자리는 단순하게 비우고 중요한 것은 다른 곳에 둔다`),
    line('넣지 않을 것', ['글자, 숫자, 로고', '실제 인물의 얼굴', avoid].filter(Boolean).join(', ')),
  ].filter(Boolean).join('\n');
  return [
    `Create a ${clipSeconds(seconds)}-second video in a single continuous shot. No scene cuts.`,
    line('Subject (Korean)', subject), real ? 'Symbolic illustration of the story, not a record of a real event. No recognizable people.' : line('Preferred (Korean)', scene.prefer.join(', ')),
    line('Frame', `${side === 'landscape' ? '16:9 landscape' : '9:16 portrait'}, photorealistic, slow and steady camera`), line('Mood (Korean)', feel), line('Color', tone[1]),
    !real && line('Previous shot (Korean)', before), !real && line('Next shot (Korean)', after),
    line('Captions', at && `keep the ${PLACE[at] ?? 'caption'} area simple and uncluttered`), line('Avoid', ['on-screen text, numbers, logos, faces of real people', avoid].filter(Boolean).join(', ')), 'No dialogue. Quiet ambient sound only.',
  ].filter(Boolean).join('\n');
}
/** 보낼 글. 직접 고쳤으면 그 글이다. stale이면 고친 뒤에 장면이나 분위기가 바뀌었다 */
export function orderText(kind: Kind, about: About) {
  const auto = autoOrder(kind, about), own = about.scene.order?.[kind] ?? null;
  return {text: own?.text ?? auto, auto, own: own !== null, stale: own !== null && own.base !== auto};
}

/** AI가 다듬은 글을 저장할 칸. 기다리는 사이에 글을 고쳤으면 덮지 않게 null이다. base는 시킬 때의 자동 글이라, 그 뒤에 장면이 바뀐 것을 알 수 있다 */
export const polished = (kind: Kind, before: Order | null, now: Order | null, made: {text: string; base: string}): Partial<Order> | null => ((before?.[kind]?.text ?? null) === (now?.[kind]?.text ?? null) ? {[kind]: made} : null);

/** 화면과 서버가 같은 장면에서 같은 글을 만들게, 앞뒤 장면까지 여기서 꺼낸다 */
export function aboutOf(rows: {id: string; seconds: number}[], scenes: Scene[], id: string, {mood, look, side}: Pick<About, 'mood' | 'look' | 'side'>): About | null {
  const at = rows.findIndex((r) => r.id === id), find = (n: number) => scenes.find((s) => s.id === rows[n]?.id), scene = find(at);
  // 앞뒤가 실제 인물의 장면이면 그 사람의 모습이 섞이지 않게 넘기지 않는다
  const near = (n: number) => { const s = find(n); return s && !isReal(s) ? s.shows : null; };
  return at < 0 || !scene ? null : {scene, before: near(at - 1), after: near(at + 1), mood, look, side, seconds: rows[at]!.seconds};
}

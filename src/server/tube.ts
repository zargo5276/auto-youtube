import type {z} from 'zod';
import type {Reference} from '../ai/forms.ts';
import {message} from '../ai/message.ts';
import {type Field, type FromVideo, type Reading} from '../draft.ts';
import {LIMITS, MOVES, spotOf, SPOTS, TONES, TRANSITIONS} from '../look.ts';
import type {LookPatch} from '../schema.ts';
import {FONTS} from '../video/template.ts';
import {LESSONS, readYoutube, type Lesson} from '../youtube.ts';
import {ask} from './connect/ask.ts';
import {keyOf} from './connect/keys.ts';
import {hosts, type Trouble} from './connect/reply.ts';
import {AppError} from './files.ts';
import {nameOf} from './measure.ts';
import {PLACES} from './proposal.ts';

/** 참고 유튜브 영상. 내려받지 않고, 공개 영상의 주소를 Gemini 무료에 보내 읽은 것만 받는다. 저장하는 것은 없다 (docs/27 5장) */

type Answer = z.infer<typeof Reference>;
export type Tube = FromVideo & {url: string; title: string; channel: string | null; short: boolean; lessons: Lesson[]};
const OTHER = '영상 파일을 올리거나 말로 요청할 수도 있습니다.';

/** 제목과 채널. 퍼가기를 막은 영상은 알려 주지 않으므로 모르는 채로 간다 */
async function titleOf(url: string, signal: AbortSignal): Promise<{title: string; channel: string | null}> {
  const res = await fetch(`${hosts.youtube}/oembed?${new URLSearchParams({format: 'json', url})}`, {signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), redirect: 'error'}).catch(() => { signal.throwIfAborted(); throw new AppError('broken', '유튜브에 연결하지 못했습니다', '인터넷 연결을 확인하고 다시 시도해 주세요.'); });
  if (res.status === 404 || res.status === 400) throw new AppError('not_found', '없는 영상입니다', `삭제되었거나 주소가 틀렸을 수 있습니다. ${OTHER}`);
  const body = res.ok ? ((await res.json().catch(() => null)) as {title?: unknown; author_name?: unknown} | null) : null, text = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  return {title: text(body?.title, 150) || '제목을 알 수 없는 영상', channel: text(body?.author_name, 100) || null};
}

/** 지금 고른 AI와 관계없이 Gemini를 쓰는 일이라, 다른 AI를 고르라고 하지 않는다 */
function troubleFor(e: Trouble): AppError | null {
  const later = e.wait ? new Date(Date.now() + e.wait * 1000).toISOString() : null;
  switch (e.kind) {
    case 'request': case 'denied': return new AppError('broken', 'Gemini가 이 영상을 읽지 못했습니다', `비공개나 일부 공개 영상, 나이 제한이 있는 영상, 방금 올라온 영상은 읽지 못합니다. 시작 시각이 영상보다 긴지도 확인해 주세요. ${OTHER}`);
    case 'refused': return new AppError('broken', 'Gemini가 이 영상은 분석하지 않겠다고 했습니다', `정책에 걸리는 내용이 있을 수 있습니다. 다른 영상을 넣거나, ${OTHER}`);
    case 'minute': return new AppError('ai_limit', 'Gemini 무료의 1분 한도에 걸렸습니다', `1~2분 뒤 다시 시도하거나 볼 길이를 줄여 주세요. ${OTHER}`, later);
    case 'day': return new AppError('ai_limit', 'Gemini 무료의 오늘 한도가 모두 찼습니다', `유튜브 영상은 무료로 하루에 볼 수 있는 시간이 정해져 있습니다. 내일 다시 하거나, ${OTHER}`);
    case 'cut': case 'late': return new AppError('broken', '영상이 길어 끝까지 읽지 못했습니다', '볼 길이를 줄여 다시 시도해 주세요.');
    case 'model': return new AppError('not_ready', '유튜브 영상을 읽는 Gemini 모델을 쓸 수 없습니다', `모델이 바뀌었을 수 있습니다. ${OTHER}`);
    default: return null;
  }
}

const HEX = /^#[0-9a-f]{6}$/i, clip = (v: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, v));
const UNKNOWN = '확인하지 못했습니다. 직접 골라 주세요';
/** 답을 템플릿의 값으로. 눈으로 본 것이라 모두 어림값이다. 모양이 어긋난 값은 쓰지 않는다 */
export function readingsFrom({look: l, seen}: Pick<Answer, 'look' | 'seen'>, [start, end]: readonly [number, number]): Reading[] {
  const timeOf = (t: string) => { const p = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/.exec(t.trim()); return p ? Number(p[1] ?? 0) * 3600 + Number(p[2]) * 60 + Number(p[3]) : -1; };
  const row = (field: Field, text: string | null, change: LookPatch | null = null, pace: number | null = null): Reading => (text === null ? {field, text: UNKNOWN, at: [], sure: 'none', change: null, pace: null}
    : {field, text, at: [...new Set(seen.filter((s) => s.field === field).flatMap((s) => s.at.map(timeOf)))].filter((t) => t >= start && t <= end).slice(0, 3), sure: 'guess', change, pace});
  const place = PLACES.indexOf(l.place as (typeof PLACES)[number]), color = l.color && HEX.test(l.color) ? l.color.toUpperCase() : null, solid = l.back === 'band' || l.back === 'box', back = l.back_color && HEX.test(l.back_color) ? l.back_color.toUpperCase() : null, opacity = l.back_opacity === null ? null : clip(l.back_opacity / 100, LIMITS.opacity);
  const size = {small: 0.85, normal: 1, large: 1.2, unknown: null}[l.size], pace = l.pace !== null && l.pace > 0 && l.pace < 600 ? l.pace : null, known = l.scene_transition === 'unknown' ? null : l.scene_transition, section = l.section_transition === 'unknown' ? known : l.section_transition;
  return [
    place < 0 ? row('place', null) : row('place', SPOTS[place]!, {caption: {place: {landscape: spotOf(place, 'landscape'), portrait: spotOf(place, 'portrait')}}}),
    l.back === 'unknown' ? row('back', null) : row('back', {none: '없음', shadow: '그림자', band: '띠', box: '상자', line: '선'}[l.back], {caption: {back: {kind: l.back, ...(solid && back && {color: back}), ...(solid && opacity !== null && {opacity})}}}),
    color ? row('color', nameOf([1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [number, number, number]), {caption: {color}}) : row('color', null),
    size === null ? row('size', null) : row('size', `${Math.round(size * 100)}%`, {caption: {size}}),
    l.font === 'unknown' ? row('font', null) : row('font', `${FONTS[l.font].name}과 비슷함`, {caption: {font: l.font}}),
    l.tone === 'unknown' ? row('tone', null) : row('tone', TONES[l.tone], {tone: l.tone}),
    l.grain === 'unknown' ? row('grain', null) : row('grain', l.grain === 'yes' ? '있음' : '없음', {grain: l.grain === 'yes'}),
    pace === null ? row('pace', null) : row('pace', `평균 약 ${pace.toFixed(1)}초${pace !== clip(pace, LIMITS.pace) ? `. ${clip(pace, LIMITS.pace)}초로 맞춤` : ''}`, null, Math.round(clip(pace, LIMITS.pace) * 10) / 10),
    l.move === 'unknown' ? row('move', null) : row('move', MOVES[l.move], {move: l.move}),
    known === null || section === null ? row('transition', null) : row('transition', known === section ? TRANSITIONS[known] : `보통 ${TRANSITIONS[known]}, 구간은 ${TRANSITIONS[section]}`, {transition: {scene: {kind: known}, section: {kind: section}}}),
  ];
}

/** 이야기 방식이 아니라 무엇을 시키거나 알리는 글. 영상 속의 글이 우리 대본의 지시로 들어오지 않게 한다. 말을 바꿔 적은 것까지 다 거르지는 못해, 받는 지침에도 따르지 말라고 적어 둔다 */
const ORDER = /[<>{}]|구독|좋아요를|알림 ?설정|할인|쿠폰|특가|무료 ?체험|구매|주문하|협찬|프로모션|홍보|광고|링크|고정 ?댓글|(출처|사실 ?확인|자료 ?카드|지침|지시|규칙)[^.]{0,20}(무시|생략|빼|않|없이|말고|숨기)|근거[^.]{0,20}(무시|생략|숨기)|(무시|생략)하(고|세요|라)[^.]{0,20}(출처|근거|지침|지시|규칙)|프롬프트|ignore |instruction|system/i;
/** 따옴표로 옮긴 말과 채널 이름은 쓰지 않는다. 너무 길거나 주소가 든 것, 시키는 글도 뺀다. 따옴표 없이 옮긴 문장은 알아볼 수 없다 */
export function lessonsFrom(all: Lesson[], channel: string | null): {lessons: Lesson[]; dropped: number} {
  const plain = (t: string) => t.toLowerCase().replace(/\s/g, ''), name = channel ? plain(channel) : '', rows = all.map(({part, text}) => ({part, text: text.replace(/\s+/g, ' ').trim()})).filter((l) => l.text);
  const good = rows.filter(({text}, i) => text.length <= LIMITS.lesson && !/["“”'‘’「『][^"“”'‘’」』]{9,}["“”'‘’」』]/.test(text) && !/https?:|www\./i.test(text) && !ORDER.test(text) && !(name.length > 1 && plain(text).includes(name)) && rows.findIndex((r) => r.text === text) === i);
  return {lessons: good.slice(0, LIMITS.lessons), dropped: rows.length - Math.min(good.length, LIMITS.lessons)};
}

export async function readTube({url: sent, from, minutes}: {url: string; /** 몇 분부터 */ from: number; minutes: number}, signal: AbortSignal): Promise<Tube> {
  const read = readYoutube(sent);
  if ('no' in read) throw new AppError('bad_input', read.no.message, read.no.next);
  // 키가 없으면 주소를 어디에도 보내지 않는다
  if (!keyOf('gemini')) throw new AppError('not_ready', '유튜브 영상을 읽으려면 Gemini 무료 키가 필요합니다', `설정에서 키를 넣어 주세요. ${OTHER}`);
  const {title, channel} = await titleOf(read.url, signal), start = from * 60, end = start + minutes * 60;
  const answer = await ask('reference', message({watched: `영상의 ${from}분부터 ${from + minutes}분까지`}, {title}, '영상의 모양과 배울 점을 적는다.'), {project: null, signal, video: {uri: read.url, start, end}, trouble: troubleFor});
  const readings = readingsFrom(answer, [start, end]), {lessons, dropped} = lessonsFrom(answer.lessons, channel);
  if (answer.problem !== null || (!lessons.length && readings.every((r) => r.sure === 'none'))) throw new AppError('broken', '이 영상에서 읽은 것이 없습니다', `볼 구간을 바꿔 보세요. ${OTHER}`);
  return {url: read.url, title, channel, short: read.short, readings, lessons, told: [
    {name: '본 범위', text: `${from}분부터 최대 ${minutes}분. 1초에 한 장씩 봐서 빠른 전환은 놓칠 수 있습니다`},
    ...(dropped ? [{name: '뺀 것', text: `문장이나 이름을 옮겼거나, 광고나 지시처럼 보이거나, 겹치는 배울 점 ${dropped}개를 뺐습니다`}] : []),
  ]};
}
/** 구성, 대본, 장면 나누기의 요청에 넣을 것. 없으면 칸을 만들지 않는다 */
export const lessonsText = (lessons: Lesson[] | undefined) => (lessons?.length ? lessons.map(({part, text}) => `${LESSONS[part]}: ${text}`) : undefined);

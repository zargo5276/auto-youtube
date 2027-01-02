import {checkBrief, goodOptions, ideaProblem, within} from '../ai/checks.ts';
import {message} from '../ai/message.ts';
import {briefStep, choose, isList, ITEMS, NAMES, textOf, type Item, type Looked} from '../brief.ts';
import {LIMITS} from '../look.ts';
import type {Brief, BriefPatch, Idea, Research} from '../schema.ts';
import {ask} from './connect/ask.ts';
import {search, type Found} from './connect/found.ts';
import {AppError, listProjects, editPart, patchProject, readPart, readProject, readSettings} from './files.ts';
import type {Work} from './jobs.ts';
import {dropThumbs, saveThumb} from './media.ts';
import {cardsFor, twice} from './story.ts';
import {counting, countKey, isOldBrief, printAbout, printTopic} from './view.ts';

/** 주제 추천과 세부 정하기 (docs/28 8장) */

type Card = Research['materials'][number];
const known = (...texts: (string | null | undefined)[]) => texts.filter(Boolean).join('\n');

/* ───────── 주제 추천 ───────── */

/** 다른 영상의 제목과 주제. 읽을 수 없는 영상 하나가 추천을 막지 않는다 */
const madeBy = (except: string) => listProjects().filter((id) => id !== except).flatMap((id) => {
  try { const {title, topic} = readProject(id); return [...new Set([title, topic])].filter((t) => t.trim() && t !== '새 영상'); } catch (e) { if (!(e instanceof AppError)) throw e; return []; }
});
/** 다른 영상에서 최근에 보여 준 추천 주제. 새 영상마다 같은 카드가 나오지 않게 한다. 보여 준 적 없는 여분은 넣지 않는다 */
const shownElsewhere = (except: string) => listProjects().filter((id) => id !== except).flatMap((id) => {
  try { const {updated, ideas} = readProject(id); return ideas.length ? [{updated, ideas: ideas.filter((x) => !x.spare)}] : []; } catch (e) { if (!(e instanceof AppError)) throw e; return []; }
}).sort((a, b) => a.updated.localeCompare(b.updated)).flatMap((x) => x.ideas).slice(-LIMITS.recent);
const plain = (q: string | undefined) => (q ?? '').trim().toLowerCase();
export const HOW_MANY = 6, MORE = 3;

export type Wish = {fields?: string[]; /** 이 주제와 닮은 것 */ like?: string};
/** 화면에 보이는 추천 주제. 뺀 것과 남은 여분은 뺀다 */
const isShown = (x: Idea) => !x.hidden && !x.spare;
/** 추천 주제를 받아 저장한다. 자료를 세는 일은 뒤에서 하고, 셀 때마다 told로 알린다. 세는 동안에도 카드를 고를 수 있다 */
export async function recommend(id: string, {fields = [], like}: Wish, told: () => void) {
  const p = readProject(id), {status, missing} = readPart(id, 'research'), made = madeBy(id), text = like ? '' : p.topic.trim(), {interests} = readSettings(), blank = !text && !fields.length && !like;
  // 화면에 둘 수 있는 만큼만 더 받는다. 자리가 없으면 AI를 부르지 않는다
  const wanted = like ? Math.min(MORE, LIMITS.ideas - p.ideas.filter(isShown).length) : HOW_MANY;
  if (wanted < 1) throw new AppError('bad_input', `추천 주제는 ${LIMITS.ideas}개까지 둘 수 있습니다`, '관심 없는 주제를 빼거나 “다시 추천받기”를 눌러 주세요.');
  // 통째로 다시 받으면 여분은 버린다. 보여 준 적이 없으니 다시 나와도 된다
  const shown = p.ideas.filter((x) => like || !x.spare).map((x) => x.topic), seen = [...shown, ...(like ? [like] : [])], recent = shownElsewhere(id);
  const given = {text, detail: like ? '' : p.detail, fields: fields.join(', '), like, ...(blank && interests.length && {interests: interests.join(', ')}), ...(made.length && {made: /* 최근 것부터 */ made.slice(-80)}), ...(seen.length + recent.length && {seen: [...new Set([...recent.map((x) => x.topic), ...seen])]}), ...(status === 'need_material' && missing.length && {missing})};
  const said = known(p.topic, p.detail, like), rules = {made, seen, known: said}, stale = {...rules, seen: recent.map((x) => x.topic)};
  // 글이 달라도 자료 검색어가 같으면 같은 소재다
  const subjects = new Set(recent.flatMap((x) => x.looks.filter((l) => l.source === 'commons').map((l) => plain(l.q)))), isRecent = (x: Parameters<typeof ideaProblem>[0]) => (subjects.has(plain(x.search.commons)) ? `최근에 보여 준 것과 소재가 같다: ${x.topic}` : ideaProblem(x, [], stale));
  /** 걸리지 않은 카드만 차례로 모은다 */
  const good = (all: Parameters<typeof ideaProblem>[0][]) => all.reduce<typeof all>((kept, x) => (isRecent(x) || ideaProblem(x, kept, rules) ? kept : [...kept, x]), []);
  const kept: Parameters<typeof ideaProblem>[0][] = [], again: typeof kept = [];
  const {failed} = await twice((note) => ask('ideas', message(given, {}, `추천 주제 ${wanted + 2}개를 낸다.${note}`), {project: id}), ({ideas}) => {
    // 두 번째 답은 첫 번째에서 쓸 수 있던 것에 더한다
    const all = good([...kept, ...ideas]), bad = ideas.flatMap((x, i) => isRecent(x) ?? ideaProblem(x, ideas.slice(0, i), rules) ?? []);
    again.push(...ideas);
    kept.splice(0, Infinity, ...all);
    return all.length < wanted ? [...bad, `쓸 수 있는 주제가 ${all.length}개뿐이다. 앞의 것과 다른 주제를 더 낸다`] : [];
  });
  // 새 소재가 하나도 없으면 다른 영상에서 보여 준 것이라도 보인다. 빈손으로 두는 것보다 낫다
  if (!kept.length) kept.push(...again.reduce<typeof kept>((all, x) => (ideaProblem(x, all, rules) ? all : [...all, x]), []));
  if (!kept.length) throw failed ?? new AppError('broken', '새로운 주제를 추천받지 못했습니다', '분야를 바꾸거나 관심 있는 것을 다르게 적어 주세요.');
  const from = like ? `“${like}”와 비슷한 주제` : [fields.length && `${fields.join(', ')} 분야`, text && '적은 내용'].filter(Boolean).join('와 ') || (interests.length ? `관심 분야(${interests.join(', ')})` : '여러 분야');
  const cards = kept.map(({search: q, ...x}, i): Idea => ({
    topic: x.topic.trim(), question: x.question.trim(), shows: x.shows.trim(), from, thumb: null, hidden: false, spare: i >= wanted,
    looks: (['commons', 'nasa', 'pixabay'] as const).flatMap((source) => (q[source]?.trim() ? [{source, q: q[source].trim(), found: null, total: null, state: 'wait' as const}] : [])),
  }));
  const now = readProject(id).ideas, hidden = now.filter((x) => x.hidden).slice(-LIMITS.ideas), old = now.filter(isShown), at = old.findIndex((x) => x.topic === like);
  // 닮은 주제는 누른 카드 바로 뒤에 둔다. 여분은 "관심 없음"의 빈자리를 채울 때 꺼낸다
  const fresh = cards.filter((x) => !x.spare), spare = [...(like ? now.filter((x) => x.spare && !x.hidden) : []), ...cards.filter((x) => x.spare)].slice(-HOW_MANY);
  patchProject(id, {ideas: [...(like ? old.toSpliced(at + 1, 0, ...fresh) : fresh), ...spare, ...hidden]});
  dropThumbs(id, now.map((x) => x.thumb));
  countLater(id, fresh, told);
}

/** 자료를 뒤에서 센다. 기다리지 않는다 */
function countLater(id: string, cards: Idea[], told: () => void) {
  for (const {topic} of cards) counting.add(countKey(id, topic));
  told();
  for (const card of cards) void count(id, card).catch((e: unknown) => console.error(`자료를 세지 못했다: ${e instanceof AppError ? e.code : (e as Error).name}`)).finally(() => { counting.delete(countKey(id, card.topic)); told(); });
}
/** 카드 하나의 자료를 세고 작은 그림 하나를 받는다. 한 곳에 한 번에 하나씩만 묻고 바쁘면 쉬는 일은 search가 한다 */
async function count(id: string, card: Idea) {
  let thumb: string | null = null;
  const all = await Promise.all(card.looks.map(async (l) => ({look: l, ...(await search(id, l.source, l.q))})));
  // 이름으로 찾은 곳의 사진을 먼저 쓴다
  const pictures: Found[] = all.flatMap((l) => l.items.filter((x) => x.kind === 'photo').slice(0, 2));
  for (const x of pictures) if ((thumb = await saveThumb(id, x.thumb_url))) break;
  const looks = all.map(({look, state, items, total}): Looked => ({...look, state, ...(state === 'ok' ? {found: items.length, total} : {found: null, total: null})}));
  // 그 사이 없어진 카드의 그림은 남기지 않는다
  if (!editIdea(id, card.topic, {looks, thumb})) dropThumbs(id, [thumb]);
}
/** 바빠서 찾아보지 못한 카드의 자료만 다시 센다. AI는 부르지 않는다. 이미 센 곳은 하루 동안 보관한 결과를 쓴다 */
export function recount(id: string, topic: string, told: () => void) {
  const card = readProject(id).ideas.find((x) => x.topic === topic);
  if (!card) throw new AppError('not_found', '없는 추천 주제입니다', '화면을 새로 고쳐 주세요.');
  if (!counting.has(countKey(id, topic))) countLater(id, [card], told);
}
function editIdea(id: string, topic: string, change: Partial<Idea>) {
  const {ideas} = readProject(id);
  // 그 사이 다시 추천받아 없어진 카드면 그대로 둔다
  if (ideas.some((x) => x.topic === topic)) return patchProject(id, {ideas: ideas.map((x) => (x.topic === topic ? {...x, ...change} : x))});
}
/** "관심 없음"과 그 되돌리기. 뺀 자리는 남은 여분으로 채운다. 여분이 없으면 빼기만 하고 AI는 부르지 않는다 */
export function hideIdea(id: string, topic: string, hidden: boolean, told: () => void) {
  const {ideas} = readProject(id), at = ideas.findIndex((x) => x.topic === topic), extra = hidden && at >= 0 && isShown(ideas[at]!) ? ideas.find((x) => x.spare && !x.hidden) : undefined;
  if (at < 0) throw new AppError('not_found', '없는 추천 주제입니다', '화면을 새로 고쳐 주세요.');
  const card = extra && {...extra, spare: false}, next = ideas.map((x) => (x.topic === topic ? {...x, hidden} : x));
  patchProject(id, {ideas: card ? next.toSpliced(at, 0, card).filter((x) => x !== extra) : next});
  if (card) countLater(id, [card], told);
}

/* ───────── 세부 정하기 ───────── */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Answer = Awaited<ReturnType<typeof ask<'brief'>>>;
const valuesOf = (brief: Brief, items: readonly Item[]) => Object.fromEntries(items.map((i) => [i, brief[i].value]));

/** 답 하나를 저장할 항목으로. 상세 내용에서 뽑은 것은 이용자가 정한 것이라 잠근다. 정한 말은 첫 보기에 있으므로, 그것을 쓸 수 없으면 잠그지 않는다. 쓸 수 있는 보기가 없으면 null이다 */
function itemFrom<K extends Item>(item: K, answer: Answer['items'][number], detail: string, facts: string): Brief[K] | null {
  const options = goodOptions(answer, facts), mine = answer.said !== null && within(answer.said, detail) && options[0] !== undefined && options[0] === answer.options[0]?.trim(), mark = {by: mine ? ('user' as const) : ('ai' as const), locked: mine};
  if (isList(item)) return (!options.length && (item === 'parts' || answer.options.length) ? null : {value: options.slice(0, LIMITS.parts), options: options.slice(0, LIMITS.parts), ...mark}) as Brief[K] | null;
  return (options[0] ? {value: options[0], options: options.slice(0, 3), ...mark} : null) as Brief[K] | null;
}
/** 바뀐 항목(done)은 앞의 주제의 것도, 말로 부탁한 것도 아니다 */
const marksOf = ({old, asked}: Pick<Brief, 'old' | 'asked'>, done: readonly Item[]) => ({old: old.filter((i) => !done.includes(i)), asked: asked.filter((i) => !done.includes(i))});

export type Asked = {/** 없으면 잠그지 않은 것 모두 */ item?: Item; /** 말로 부탁한 것 */ request?: string};
export type Told = {changed: Item[]; /** 기다리는 사이 직접 바꿔 AI의 답을 쓰지 않은 항목 */ missed: Item[]; /** 부탁을 들어주려면 바꿔야 하지만 잠근 항목 */ locked: Item[]; /** 답을 받았지만 쓸 수 있는 보기가 없던 항목과 까닭 */ dropped: {item: Item; why: string}[]; /** AI의 말. 바뀐 것이 없으면 null이다 */ say: string | null};
/** 세부 항목을 추천받는다. 잠근 항목은 AI가 무엇이라고 답하든 저장한 글을 그대로 둔다. 앞의 주제로 받은 것이면 하나만 시켜도 잠그지 않은 것을 모두 다시 받는다 */
export async function recommendBrief(id: string, {item, request}: Asked): Promise<Told> {
  const p = readProject(id), {brief} = p, stale = isOldBrief(p);
  if (!p.topic.trim()) throw new AppError('bad_input', '주제가 비어 있습니다', '주제를 먼저 정해 주세요.');
  if (item && brief?.[item].locked) throw new AppError('bad_input', `“${NAMES[item]}” 항목이 잠겨 있습니다`, '다시 추천받을 항목의 잠금을 풀어 주세요.');
  const free = ITEMS.filter((i) => !brief?.[i].locked), wanted = brief && item && !stale ? [item] : free, held = brief ? ITEMS.filter((i) => brief[i].locked) : [];
  if (!wanted.length) throw new AppError('bad_input', '모든 항목이 잠겨 있습니다', '다시 추천받을 항목의 잠금을 풀어 주세요.');
  // 앞의 주제로 받은 추천과 앞의 주제로 모은 자료는 참고하지 않는다
  const now = brief && !stale ? brief : null, {materials, from: searched} = readPart(id, 'research'), cards = now && searched === printTopic(p) ? materials.filter((m) => !m.kept) : [], some = request !== undefined && now !== null;
  const facts = known(p.topic, p.detail, request, ...held.map((i) => textOf(brief![i].value)), ...cards.flatMap((m) => [m.claim, m.quote, m.quote_ko]));
  const current = now ? Object.fromEntries(ITEMS.filter((i) => !now[i].locked).map((i) => [i, {value: now[i].value, options: now[i].options}])) : undefined;
  const {answer, failed} = await twice(
    (note) => ask('brief', message(
      {topic: p.topic, detail: p.detail, format: p.format === 'long' ? '가로 영상' : '세로 쇼츠', seconds: p.target_seconds, items: wanted, ...(held.length && {locked: valuesOf(brief!, held)}), current, request},
      cards.length ? {materials: cardsFor(cards)} : {}, `${some ? '부탁을 반영한다.' : request ? '세부 항목을 모두 추천하면서 부탁도 반영한다.' : now ? '지금과 다른 새 추천을 낸다.' : '세부 항목을 추천한다.'}${note}`,
    ), {project: id}),
    (a) => checkBrief(a, some ? null : wanted, facts, now && !some ? Object.fromEntries(wanted.map((i) => [i, now[i].options])) : {}),
  );
  const fresh = readProject(id);
  if (printAbout(fresh) !== printAbout(p)) throw new AppError('changed', '추천을 기다리는 사이 주제나 상세 내용이 바뀌었습니다', '바뀐 내용으로 다시 요청해 주세요.');
  const change: Partial<Brief> = {}, told: Told = {changed: [], missed: [], locked: [], dropped: [], say: null};
  for (const a of answer.items) {
    if (held.includes(a.item)) { told.locked.push(a.item); continue; }
    if (!wanted.includes(a.item) || told.changed.includes(a.item)) continue;
    // 처음 받을 때 뺄 부분을 쓸 수 없으면 비워 둔다
    const made = itemFrom(a.item, a, p.detail, facts) ?? (!brief && a.item === 'leave_out' ? itemFrom(a.item, {...a, options: []}, '', facts) : null);
    if (!made) { told.dropped.push({item: a.item, why: a.options.some((o) => o.trim() && o.trim().length <= LIMITS.brief) ? '조사하지 않은 숫자가 들어 있어' : '글이 너무 길거나 비어 있어'}); continue; }
    // 기다리는 사이 직접 바꾸거나 잠근 항목은 그것이 이긴다
    if (!same(fresh.brief?.[a.item], brief?.[a.item])) { told.missed.push(a.item); continue; }
    if (some && same(made.value, brief![a.item].value)) continue;
    Object.assign(change, {[a.item]: made});
    told.changed.push(a.item);
  }
  // 하나도 쓰지 못했고 다시 받지도 못했으면 그 까닭을 알린다
  if (failed && !told.changed.length && !told.missed.length && !told.locked.length) throw failed;
  // 바뀐 것이 없는데 바꿨다고 말하지 않는다
  if (told.changed.length) told.say = answer.say?.trim() || null;
  const next = {...fresh.brief, ...change};
  // 처음 받을 때는 일곱 항목이 모두 있어야 한다
  if (ITEMS.some((i) => !next[i])) throw failed ?? new AppError('broken', '추천을 모두 받지 못했습니다', '다시 요청해 주세요.');
  // 앞의 주제의 것이 남은 항목은 계속 알린다. 기다리는 사이 직접 바꾼 것은 새 주제의 것이다
  const {old, asked} = marksOf(fresh.brief ?? {old: [], asked: []}, told.changed), left = stale ? ITEMS.filter((i) => !told.changed.includes(i) && !told.missed.includes(i)) : old;
  patchProject(id, {brief: {...next, from: printAbout(fresh), old: left, asked: request ? [...asked, ...told.changed] : asked} as Brief});
  // 모은 자료를 보고 낸 추천은 다시 조사하지 않아도 된다. 말로 부탁한 것은 자료에 없을 수 있어 다시 조사한다
  if (cards.length && !request && change.parts) { const parts = change.parts.value; editPart(id, 'research', (r) => ({parts: [...new Set([...(r.parts ?? []), ...parts])]})); }
  return told;
}
/** 화면이 바꾼 칸만 합친다. 그 사이 다른 창에서 잠근 항목이면 하나도 바꾸지 않는다. 이미 그 값이면(같은 것을 두 번 보냈으면) 바뀔 것이 없어 막지 않는다 */
export function mergeBrief(brief: Brief, change: BriefPatch): Brief {
  const items = ITEMS.filter((i) => change[i]), taken = items.find((i) => change[i]!.seen === false && brief[i].locked && briefStep(brief, {[i]: change[i]}));
  if (taken) throw new AppError('changed', `“${NAMES[taken]}” 항목이 다른 창에서 잠겼습니다`, '바꾸려면 잠금을 먼저 풀어 주세요.');
  return {...brief, old: marksOf(brief, items).old, ...Object.fromEntries(items.map((i) => { const {seen: _, ...cells} = change[i]!; return [i, {...brief[i], ...cells}]; }))} as Brief;
}
/** 화면에서 고르거나 직접 적거나 잠근 항목 */
export function saveBrief(id: string, change: BriefPatch) {
  const p = readProject(id);
  if (!p.brief) throw new AppError('changed', '세부 항목이 아직 없습니다', '화면을 새로 고쳐 주세요.');
  return patchProject(id, {brief: mergeBrief(p.brief, change)});
}

/** 조사한 뒤 사실에 맞게 다시 추천하는 항목. 시청자, 뺄 부분, 말투는 조사 결과에 달려 있지 않다 */
const AFTER = ['angle', 'parts', 'question', 'ending'] as const satisfies Item[];
/** 조사한 자료로 잠그지 않은 항목을 다시 추천하고, 어긋난 잠근 항목은 고치지 않고 알린다 */
export async function fitBrief({project: id, signal}: Work, materials: Card[]): Promise<{conflicts: Research['conflicts']; /** 자료를 보고 새로 낸 다룰 부분 */ parts: string[]}> {
  const none = {conflicts: [], parts: []};
  const p = readProject(id), {brief} = p;
  if (!brief) return none;
  const todo = AFTER.filter((i) => !brief[i].locked), held = ITEMS.filter((i) => brief[i].locked);
  if (!todo.length && !held.length) return none;
  const facts = known(p.topic, p.detail, ...held.map((i) => textOf(brief[i].value)), ...materials.flatMap((m) => [m.claim, m.quote, m.quote_ko]));
  const {answer, failed} = await twice(
    (note) => ask('brief', message({topic: p.topic, detail: p.detail, seconds: p.target_seconds, items: todo, ...(held.length && {locked: valuesOf(brief, held)}), current: valuesOf(brief, ITEMS.filter((i) => !held.includes(i)))}, {materials: cardsFor(materials)},
      `조사한 자료에 맞게 항목을 다시 추천한다. 지금 추천이 자료와 맞으면 그대로 두어도 된다.${held.length ? ' 잠근 항목이 자료와 어긋나는지 본다.' : ''}${note}`), {project: id, signal}),
    (a) => checkBrief(a, todo, facts),
  );
  if (failed && todo.length && !answer.items.some((a) => (todo as Item[]).includes(a.item))) throw failed;
  const fresh = readProject(id).brief, change: Partial<Brief> = {};
  if (!fresh) return none;
  for (const a of answer.items) {
    if (!(todo as Item[]).includes(a.item) || !same(fresh[a.item], brief[a.item])) continue;
    const made = itemFrom(a.item, {...a, said: null}, '', facts);
    if (made) Object.assign(change, {[a.item]: made});
  }
  patchProject(id, {brief: {...fresh, ...change, ...marksOf(fresh, Object.keys(change) as Item[])}});
  const conflicts = answer.conflicts.filter((c, i, all) => held.includes(c.item) && c.note.trim() && all.findIndex((x) => x.item === c.item) === i).map((c) => ({...c, value: textOf(brief[c.item].value)}));
  return {conflicts, parts: change.parts?.value ?? []};
}

/** 고른 방향의 관점, 시작 질문, 결말을 이어받는다. 잠근 항목은 그대로다. 앞의 것은 직접 적은 것까지 보기로 남긴다 */
export function briefWith(brief: Brief, {angle, question, ending}: Pick<Research['directions'][number], 'angle' | 'question' | 'ending'>): Brief {
  const next = {...brief};
  for (const [item, text] of [['angle', angle], ['question', question], ['ending', ending]] as const) {
    const value = text.trim().slice(0, LIMITS.brief), old = brief[item];
    if (value && !old.locked) next[item] = {value, options: [value, ...choose(old, value, LIMITS.parts).options.filter((o) => o !== value)].slice(0, 4), by: 'ai', locked: false};
  }
  return next;
}

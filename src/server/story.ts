import {z} from 'zod';
import * as check from '../ai/checks.ts';
import type * as ai from '../ai/forms.ts';
import {message} from '../ai/message.ts';
import type {Asks, Fact, Media, Project, Research, Scenes, Script} from '../schema.ts';
import {averageSeconds, CHARS_PER_SECOND} from '../style.ts';
import {ITEMS} from '../brief.ts';
import {MOST} from '../models.ts';
import {ask} from './connect/ask.ts';
import {addressOf} from './connect/claude.ts';
import {search, type Source} from './connect/found.ts';
import {readPage} from './connect/page.ts';
import {AppError, editPart, keepBefore, patchProject, pixabayKey, print, readPart, readProject, resetAsks, resetHeard, titleFrom} from './files.ts';
import type {Work} from './jobs.ts';
import {addFound, nextId} from './media.ts';
import {fitBrief} from './topic.ts';
import {factOf, isSolid, needOf, partsOf, isStaleResearch, printCheck, printDirection, printFact, printScript, printTopic, scenesOf, viewOf, type Line} from './view.ts';
import {lessonsText} from './tube.ts';

/** 조사, 방향, 구성, 대본. AI에게 무엇을 넘기고 답을 어떻게 확인해 저장하는지가 여기에 있다 */

type Direction = Research['directions'][number];
type Section = Script['sections'][number];
type Material = Research['materials'][number];

const changed = (what: string) => new AppError('changed', `작업하는 사이 ${what} 바뀌었습니다`, '바뀐 내용은 그대로 두고 AI의 답은 쓰지 않았습니다. 다시 시작해 주세요.');
const now = () => new Date().toISOString();

/**
 * 답을 검사해 문제가 있으면 무엇이 문제인지 알려 주고 한 번만 다시 시킨다. 다시 시킨 것이 한도, 잘림, 끊김으로 안 되면 첫 답과 그 문제를 돌려주고 까닭을 failed에 담는다.
 * 첫 답을 쓸 수 없는 일은 부르는 쪽이 failed를 던진다. 이용자의 중지와, 설정이나 금액 때문에 멈춘 것은 그대로 던진다.
 */
export async function twice<T>(call: (note: string) => Promise<T>, problems: (answer: T) => string[]): Promise<{answer: T; problems: string[]; failed: AppError | null}> {
  const answer = await call(''), found = problems(answer);
  if (!found.length) return {answer, problems: [], failed: null};
  // 문제의 글에는 제목, 주제, 이용자의 요청이 들어 있다. 수만 적는다
  console.log(`AI 답을 다시 받습니다. 문제 ${found.length}개`);
  let again: T;
  try { again = await call(`\n먼저 낸 답에 이런 문제가 있었다. 고쳐서 다시 낸다.\n- ${found.slice(0, 20).join('\n- ')}`); } catch (e) {
    if (!(e instanceof AppError) || ['changed', 'pay'].includes(e.code)) throw e;
    console.error(`다시 받지 못해 첫 답을 씁니다. ${e.code}`);
    return {answer, problems: found, failed: e};
  }
  return {answer: again, problems: problems(again), failed: null};
}

/* ───────── AI에게 넘기는 자료 ───────── */

export const cardsFor = (materials: Material[]) => materials.map(({id, claim, quote, quote_ko, publisher, published, source_type}) => ({id, claim, quote, quote_ko, publisher, published, source_type}));
export const mediaFor = (media: Media['media'], relation = false) => media.map((m) => ({id: m.id, kind: m.kind, source: m.source, title: m.title, description: m.description.slice(0, 300), date: m.date, ...(relation && {relation: m.relation})}));
export const usable = (project: string) => readPart(project, 'media').media.filter((m) => m.relation !== 'off' && !m.ai);

/* ───────── 주제 이해 ───────── */

/** 검색할 내용을 정할 때 본 것 */
const topicOf = ({topic, detail, brief}: Project) => (brief ? print(topic, detail, brief.parts.value, brief.leave_out.value, brief.question.value) : print(topic, detail));

/** 찾을 내용과 의견을 나눈다. 이용자가 직접 쓰거나 말로 부탁한 글은 개인적인 말이 섞일 수 있어 그대로 검색에 넘기지 않는다. 직접 쓴 것이 없으면 AI를 부르지 않는다 */
async function understand(p: Project, signal: AbortSignal): Promise<NonNullable<Project['understood']>> {
  const {brief} = p, from = topicOf(p), written = p.detail.trim() !== '' || (brief !== null && (['parts', 'leave_out', 'question'] as const).some((i) => brief[i].by === 'user' || brief.asked.includes(i)));
  if (!written) return {search: [p.topic, ...(brief?.parts.value ?? [])], opinions: [], avoid: brief?.leave_out.value ?? [], from};
  const {understood} = await ask('topic', message({topic: p.topic, detail: p.detail, ...(brief && {parts: brief.parts.value, question: brief.question.value, leave_out: brief.leave_out.value})}, {}, '찾아볼 내용과 의견을 가른다.'), {project: p.id, signal});
  return {...understood, from};
}

/* ───────── 조사 ───────── */

export async function runResearch(work: Work) {
  const {project: id, signal} = work;
  let p = readProject(id);
  if (!p.topic.trim()) throw new AppError('bad_input', '주제가 비어 있습니다', '주제를 입력해 주세요.');
  const from = printTopic(p), same = () => { if (printTopic(readProject(id)) !== from) throw changed('주제가'); };
  let research = readPart(id, 'research');

  // 같은 주제로 이미 모은 것이 있으면 그 뒤부터 한다. 주제가 바뀌었거나 자료가 모자랐으면 처음부터 한다
  if (research.from === null || isStaleResearch(p, research) || research.status === 'need_material') {
    work.step('주제 이해');
    let looked = p.brief?.parts.value ?? null;
    // 가르는 사이 다룰 부분이 바뀌었으면 바뀐 것으로 다시 가른다. looked는 언제나 가를 때 본 것이다
    for (let turn = 0; turn < 3 && p.understood?.from !== topicOf(p); turn++) { looked = p.brief?.parts.value ?? null; const understood = await understand(p, signal); same(); p = patchProject(id, {understood}); }
    const avoid = p.understood!.avoid;
    work.step('자료 조사');
    const seen = new Set<string>(), plan = await ask('search', message({topic: p.topic, search: p.understood!.search, ...(avoid.length && {avoid})}, {}, '웹을 조사하고 페이지와 사진 검색어를 고른다.'), {project: id, signal, seen, queries: [p.topic, ...p.understood!.search].slice(0, MOST.searches)});
    same();
    // 앞의 조사에서 이용자가 넣은 글과 담아 둔 자료는 남긴다
    editPart(id, 'media', ({media}) => ({media: media.filter((m) => m.keep || m.source === 'mine').map((m) => ({...m, relation: null, relation_reason: null}))}));
    research = editPart(id, 'research', (old) => {
      // 지금 대본과 구성이 쓰는 카드는 근거가 끊기지 않게 남긴다
      const {lines, sections} = readPart(id, 'script'), used = new Set([...lines, ...sections].flatMap((x) => x.source_ids)), kept = old.materials.filter((m) => m.by === 'ai' && used.has(m.id)).map((m) => ({...m, kept: true}));
      const mine = old.pages.filter((x) => x.by === 'user' || kept.some((m) => m.page_id === x.id)), next = nextId('p', old.pages);
      // 검색 결과에 없던 주소는 AI가 지어낸 것이다. 결과를 읽지 못했으면 가리지 않는다
      const real = (url: string) => /^https:\/\//.test(url) && z.url().safeParse(url).success && (!seen.size || seen.has(addressOf(url)));
      const pages = plan.pages.filter((x, i, all) => real(x.url) && all.findIndex((y) => y.url === x.url) === i).slice(0, 8), texts = mine.filter((x) => x.by === 'user').length + pages.length;
      return {
        from, parts: looked, conflicts: [], status: plan.status === 'need_material' && texts < 3 ? ('need_material' as const) : ('ok' as const), premise: plan.premise, missing: plan.missing, notes: plan.notes, directions: [], materials: [...old.materials.filter((m) => m.by === 'user'), ...kept],
        pages: [...mine, ...pages.map((x) => ({id: next(), ...x, text: null, by: 'ai' as const, state: 'ok' as const}))],
        searches: plan.media.map((m) => ({...m, found: 0, state: 'failed' as const, by: 'ai' as const, at: now()})),
      };
    });
    patchProject(id, {direction: null});
  }

  const short = research.status === 'need_material', fresh = (r: Research) => r.materials.filter((m) => !m.kept), need = (r: Research) => r.pages.some((x) => x.state === 'ok' && !r.materials.some((m) => m.page_id === x.id));
  if (!short && !research.directions.length && need(research) && !fresh(research).some((m) => m.by === 'ai')) {
    work.step('자료 조사');
    await makeCards(id, p.topic, research.pages.filter((x) => !research.materials.some((m) => m.kept && m.page_id === x.id)), 'ai', signal, same);
    research = readPart(id, 'research');
  }
  if (!research.directions.length) {
    const todo = research.searches.filter((s) => s.state !== 'ok');
    for (const [i, s] of todo.entries()) {
      work.step('자료 조사', i, todo.length);
      await searchOne(id, s.source, s.q, s.looking_for, 'ai', signal, work.log);
    }
    same();
    research = readPart(id, 'research');
  }
  // 글이 모자라면 AI를 더 부르지 않고 무엇이 모자란지 보인다
  if (short) return;
  if (!fresh(research).length) {
    editPart(id, 'research', (r) => ({status: 'need_material' as const, missing: r.missing.length ? r.missing : ['사실을 확인할 수 있는 글']}));
    return;
  }

  // 잠그지 않은 세부 항목은 조사한 내용으로 다시 추천한다. 방향만 더 받을 때는 이미 맞춘 것을 쓴다
  if (p.brief && !research.directions.length) {
    work.step('세부 항목을 자료와 비교');
    const {conflicts, parts: added} = await fitBrief(work, fresh(research));
    same();
    research = editPart(id, 'research', (r) => ({conflicts, parts: [...new Set([...(r.parts ?? []), ...added])]}));
  }
  p = readProject(id);

  work.step('이야기 방향 작성');
  const media = readPart(id, 'media').media, before = research.directions.map((d) => d.question);
  const call = (note: string) => ask('directions', message({topic: p.topic, opinions: p.understood?.opinions, brief: p.brief && Object.fromEntries(ITEMS.map((i) => [i, {value: p.brief![i].value, locked: p.brief![i].locked}]))}, {materials: cardsFor(fresh(research)), found: mediaFor(media)},
    `이야기 방향 3개를 내고 사진과 영상을 나눈다.${before.length ? ` 이미 낸 방향의 질문과 다른 질문으로 한다: ${before.join(' / ')}` : ''}${note}`), {project: id, signal});
  const {answer, failed} = await twice(call, (a) => (a.status === 'ok' && !a.directions.length ? ['방향이 하나도 없다'] : []));
  if (failed) throw failed;
  same();
  const relations = new Map(answer.media.map((m) => [m.id, m]));
  const rated = editPart(id, 'media', (old) => ({media: old.media.map((m) => ({...m, relation: relations.get(m.id)?.relation ?? m.relation, relation_reason: relations.get(m.id)?.reason ?? m.relation_reason}))})).media;
  const cards = new Set(fresh(research).map((m) => m.id)), next = nextId('d', research.directions);
  editPart(id, 'research', () => ({
    status: answer.directions.length ? ('ok' as const) : ('need_material' as const), missing: answer.missing,
    directions: answer.directions.slice(0, 3).map((d) => withSupply({...d, id: next(), source_ids: d.source_ids.filter((x) => cards.has(x)), media_ids: d.media_ids.filter((x) => rated.some((m) => m.id === x && m.relation !== 'off'))}, rated, p)),
  }));
  patchProject(id, {direction: null});
}

/** 실제 자료와 관련 자료의 수를 예상 장면 수로 나눠 많음, 보통, 부족을 정한다 */
function withSupply(d: Omit<Direction, 'supply'>, media: Media['media'], p: Project): Direction {
  const good = d.media_ids.filter((id) => ['real', 'related'].includes(media.find((m) => m.id === id)?.relation ?? '')).length, ratio = good / (p.target_seconds / averageSeconds(p));
  return {...d, supply: ratio >= 0.5 ? 'many' : ratio >= 0.2 ? 'some' : 'few'};
}

/** 한 곳에서 찾아 표에 더하고 기록한다 */
async function searchOne(id: string, source: Source, q: string, looking_for: string | null, by: 'ai' | 'user', signal: AbortSignal, log: (text: string) => void) {
  const {state, items} = await search(id, source, q, signal), ids = await addFound(id, items.slice(0, 8), signal);
  editPart(id, 'research', ({searches}) => {
    const row = {source, q, looking_for, found: items.length, state, by, at: now()}, at = searches.findIndex((s) => s.source === source && s.q === q);
    return {searches: at < 0 ? [...searches, row] : searches.with(at, row)};
  });
  log(`${source} ${q}: ${state === 'ok' ? `${items.length}개` : {no_key: 'API 키가 없어 찾지 않음', busy: '검색이 바빠 찾아보지 못함', failed: '오류로 찾아보지 못함'}[state]}`);
  return ids;
}

/** 페이지의 글을 읽고 자료 카드를 만든다. 인용이 원문에 없으면 버린다 */
async function makeCards(id: string, topic: string, pages: Research['pages'], by: 'ai' | 'user', signal: AbortSignal | undefined, same = () => {}) {
  const texts = await Promise.all(pages.map(async (x) => {
    try {
      return {id: x.id, title: x.title, text: x.text ?? (await readPage(x.url!, signal)).text};
    } catch (e) {
      signal?.throwIfAborted();
      if (!(e instanceof AppError)) throw e;
      return {id: x.id, title: x.title, text: null};
    }
  }));
  editPart(id, 'research', (r) => ({pages: r.pages.map((x) => { const t = texts.find((y) => y.id === x.id); return t ? {...x, state: t.text === null ? 'failed' : 'ok'} : x; })}));
  const read = texts.filter((t): t is {id: string; title: string; text: string} => t.text !== null).slice(0, 8);
  if (!read.length) return [];
  const answer = await ask('cards', message({topic}, {pages: read}, '페이지마다 자료 카드를 만든다.'), {project: id, signal}), {kept, dropped} = check.splitCards(answer, read);
  same();
  let made: Material[] = [];
  editPart(id, 'research', (r) => {
    const urlOf = (pageId: string) => r.pages.find((x) => x.id === pageId)?.url, next = nextId('c', [...r.materials, {id: `c${r.last_card}`}]);
    // 전에 같은 페이지에서 뽑은 같은 대목이면 그 번호를 그대로 쓴다
    const same = (c: {quote: string; page_id: string}) => r.materials.find((m) => check.plain(m.quote) === check.plain(c.quote) && (m.page_id === c.page_id || (urlOf(m.page_id) && urlOf(m.page_id) === urlOf(c.page_id))));
    made = kept.map((c) => { const old = same(c); return old ? {...old, page_id: c.page_id, kept: false} : {...c, id: next(), verified: true, by, kept: false}; });
    const materials = [...r.materials.filter((m) => !made.some((x) => x.id === m.id)), ...made];
    return {
      materials, last_card: Math.max(r.last_card, ...materials.map((m) => Number(m.id.slice(1)) || 0)),
      // 남긴 카드가 모두 새 페이지로 옮겨 간 옛 페이지는 목록에서 뺀다
      pages: r.pages.filter((x) => x.by === 'user' || pages.some((y) => y.id === x.id) || materials.some((m) => m.page_id === x.id)), notes: [...r.notes, ...answer.notes, ...(dropped.length ? [`원문에서 찾지 못해 버린 자료 카드 ${dropped.length}장`] : [])],
    };
  });
  return made;
}

/** 이용자가 준 글이나 주소. 조사하기 전이면 담아 두었다가 조사할 때 함께 읽는다 */
export async function addSource(id: string, {text, url, title}: {text?: string; url?: string; title?: string}) {
  const p = readProject(id), page = url ? await readPage(url) : null;
  let added!: Research['pages'][number];
  const {from} = editPart(id, 'research', (r) => {
    added = {id: nextId('p', r.pages)(), url: page?.url ?? null, title: title?.trim() || page?.title || text!.trim().slice(0, 40), why: '직접 추가한 글', text: page ? null : text!, by: 'user', state: 'ok'};
    return {pages: [...r.pages, added]};
  });
  if (!from && !p.pasted) return {page: added, materials: []};
  return {page: added, materials: await makeCards(id, p.topic, [added], 'user', undefined)};
}

/* ───────── 자료 더 찾기 ───────── */

export async function runMore(work: Work) {
  const {project: id, signal} = work, {q} = work.options, asks = readPart(id, 'asks'), p = readProject(id), research = readPart(id, 'research');
  const words = (q ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 4);
  if (!words.length) throw new AppError('bad_input', '찾을 내용이 비어 있습니다', '찾을 내용을 입력해 주세요.');
  const auto: Source[] = ['commons', ...(research.searches.some((s) => s.source === 'nasa') ? ['nasa' as const] : [])];
  const chosen = asks.sources === 'auto' ? auto : asks.sources, sources = [...new Set<Source>([...chosen, ...(asks.reference_ok ? ['pixabay' as const] : [])])];
  const known = new Set(readPart(id, 'media').media.map((m) => m.id)), ids: string[] = [];
  const all = words.flatMap((word) => sources.map((source) => ({word, source})));
  for (const [i, {word, source}] of all.entries()) {
    work.step('자료 검색', i, all.length);
    ids.push(...await searchOne(id, source, word, null, 'user', signal, work.log));
  }
  const media = readPart(id, 'media').media, fresh = media.filter((m) => ids.includes(m.id) && (!known.has(m.id) || m.relation === null));
  if (fresh.length) {
    work.step('자료 구분');
    const answer = await ask('directions', message({topic: p.topic}, {materials: cardsFor(research.materials), found: mediaFor(fresh)}, '새로 찾은 사진과 영상을 나눈다. 방향은 이미 정했으므로 directions는 비워 둔다.'), {project: id, signal});
    const got = new Map(answer.media.map((m) => [m.id, m]));
    editPart(id, 'media', (old) => ({media: old.media.map((m) => (got.has(m.id) ? {...m, relation: got.get(m.id)!.relation, relation_reason: got.get(m.id)!.reason} : m))}));
  }
  const rated = readPart(id, 'media').media, good = [...new Set(ids)].filter((x) => rated.some((m) => m.id === x && m.relation !== 'off')), {direction} = readProject(id);
  editPart(id, 'research', (r) => ({directions: r.directions.map((d) => (direction && d.id !== direction ? d : withSupply({...d, media_ids: [...new Set([...d.media_ids, ...good])]}, rated, p)))}));
  work.step(`새 자료 ${good.filter((x) => !known.has(x)).length}개`);
}

/* ───────── 구성 ───────── */

const COUNTS: [number, string][] = [[30, '3~4개'], [60, '4개'], [300, '5~7개'], [600, '6~9개'], [Infinity, '8~10개']];
const lengthOf = (seconds: number) => ({seconds, sections: COUNTS.find(([max]) => seconds <= max)![1]});
const opinionsOf = (p: Project) => p.understood?.opinions ?? [];
/** 구성과 대본에 넘기는 세부 항목. 정하지 않은 영상이면 넘기지 않는다 */
const briefOf = ({brief}: Project) => brief && Object.fromEntries(ITEMS.map((i) => [i, brief[i].value]));

function directionOf(id: string) {
  const p = readProject(id), research = readPart(id, 'research'), direction = research.directions.find((d) => d.id === p.direction);
  if (!direction) throw new AppError('not_ready', '이야기 방향을 고르지 않았습니다', '방향을 하나 선택해 주세요.');
  const {title, question, summary, needs} = direction;
  return {p, research, from: printDirection(research, p.direction, p.brief), direction: {title, question, summary, needs}};
}
const givenFor = (id: string) => {
  const {p, research, direction} = directionOf(id);
  const materials = research.materials.filter((m) => !m.kept);
  return {p, given: {direction, brief: briefOf(p), opinions: opinionsOf(p), length: lengthOf(p.target_seconds)}, material: {materials: cardsFor(materials), found: mediaFor(usable(id), true), reference: lessonsText(p.reference?.lessons)}, cards: materials.map((m) => m.id)};
};

export async function runOutline(work: Work) {
  const {project: id, signal} = work, {from} = directionOf(id), {p, given, material, cards} = givenFor(id), before = readPart(id, 'script');
  work.step('자료에서 사실 정리');
  const {answer, failed} = await twice(
    (note) => ask('outline', message(given, material, `제목 3개와 구성을 만든다.${note}`), {project: id, signal}),
    (a) => (a.status === 'ok' ? [...(a.sections.length < 2 ? ['구간이 모자란다'] : []), ...check.checkOutline(a, p.target_seconds, cards)] : []),
  );
  if (failed && answer.sections.length < 2) throw failed;
  if (directionOf(id).from !== from) throw changed('방향이');
  if (print(readPart(id, 'script').sections) !== print(before.sections)) throw changed('구성이');
  if (answer.status === 'need_material' || !answer.sections.length) return void editPart(id, 'research', () => ({status: 'need_material' as const, missing: answer.missing}));
  enough(id);
  if (before.sections.length) keepBefore(id);
  // 길이의 합이 그래도 다르면 비율대로 맞춘다
  const fit = p.target_seconds / answer.sections.reduce((n, s) => n + s.seconds, 0), known = (x: string) => cards.includes(x), next = nextId('s', []);
  const titles = answer.titles.slice(0, 3).map((t) => ({text: t.text.slice(0, 100), source_ids: t.source_ids.filter(known)}));
  editPart(id, 'script', () => ({
    titles, promise: answer.promise, outline_from: from, missing: answer.missing, notes: answer.notes,
    sections: answer.sections.map((s) => ({...s, id: next(), seconds: Math.round(s.seconds * fit * 10) / 10, source_ids: s.source_ids.filter(known), by: 'ai' as const})),
  }));
  resetHeard(id, ['sections']);
  resetAsks(id, ['sections']);
  const fresh = readProject(id);
  if (titles[0] && (fresh.title === titleFrom(fresh.topic) || before.titles.some((t) => t.text === fresh.title))) patchProject(id, {title: titles[0].text});
  // 구성을 건너뛰면 멈추지 않고 대본까지 이어서 한다
  if (!work.options.onward) return;
  work.resume('script', {again: true});
  await runScript(work);
}
/** 모자라던 자료로 다시 해서 되었다 */
const enough = (id: string) => { if (readPart(id, 'research').status !== 'ok') editPart(id, 'research', () => ({status: 'ok' as const, missing: []})); };

export async function newTitles(id: string) {
  const {p, given, material, cards} = givenFor(id), {titles, sections, promise} = readPart(id, 'script');
  const answer = await ask('outline', message({...given, only: 'titles', current: {title: p.title, titles, promise, sections: sections.map(({by: _, ...s}) => s)}}, material, '제목만 새로 3개 쓴다.'), {project: id});
  if (!answer.titles.length) throw new AppError('broken', '새 제목을 받지 못했습니다', '다시 시도해 주세요.');
  // 이용자가 고르거나 고친 제목(project.title)은 그대로 둔다
  editPart(id, 'script', () => ({titles: answer.titles.slice(0, 3).map((t) => ({text: t.text.slice(0, 100), source_ids: t.source_ids.filter((x) => cards.includes(x))}))}));
}

export async function newSection(id: string, sectionId: string, request?: string) {
  const {given, material, cards} = givenFor(id), {sections, promise} = readPart(id, 'script'), old = sections.find((s) => s.id === sectionId);
  if (!old) throw new AppError('not_found', '없는 구간입니다', '화면을 새로 고쳐 주세요.');
  const answer = await ask('outline', message({...given, only: sectionId, current: {promise, sections: sections.map(({by: _, ...s}) => s)}, request}, material, `구간 ${sectionId}만 다시 쓴다.`), {project: id}), made = answer.sections[0];
  if (!made) throw new AppError('broken', '구간을 다시 쓰지 못했습니다', '다시 시도해 주세요.');
  editPart(id, 'script', (s) => {
    if (print(s.sections.find((x) => x.id === sectionId)) !== print(old)) throw changed('이 구간이');
    return {sections: s.sections.map((x) => (x.id === sectionId ? {...made, id: old.id, seconds: old.seconds, source_ids: made.source_ids.filter((c) => cards.includes(c)), by: 'ai' as const} : x))};
  });
}

/** 화면이 고친 목록을 저장한다. 받을 때의 것과 다르면 거절한다 */
export function saveSections(id: string, from: string, sections: Omit<Section, 'by'>[]) {
  return editPart(id, 'script', (s) => {
    if (print(s.sections) !== from) throw new AppError('changed', '다른 곳에서 구성이 바뀌었습니다', '바뀐 구성을 확인한 뒤 다시 고쳐 주세요.');
    if (new Set(sections.map((x) => x.id)).size !== sections.length) throw new AppError('bad_input', '구간의 번호가 겹칩니다', '화면을 새로 고쳐 주세요.');
    return {sections: sections.map((x) => {
      const old = s.sections.find((y) => y.id === x.id);
      return {...x, by: old && old.name === x.name && old.content === x.content ? old.by : 'user' as const};
    })};
  });
}

/* ───────── 대본 ───────── */

const SPAN = 0.1;
const rangeOf = (p: Project) => ({min: Math.round(p.target_seconds * CHARS_PER_SECOND * (1 - SPAN)), max: Math.round(p.target_seconds * CHARS_PER_SECOND * (1 + SPAN))});
const linesFor = (lines: Line[]) => lines.map(({id, section_id, kind, text, source_ids, by}) => ({id, section_id, kind, text, source_ids, by}));
const newLine = (line: z.infer<typeof ai.Script>['lines'][number], by: Line['by'] = 'ai'): Line => ({...line, by, checked: null, read_as: null, gap: null});
const twoDigits = (n: number) => String(n).padStart(2, '0');

export async function runScript(work: Work) {
  const {project: id, signal} = work, p = readProject(id), research = readPart(id, 'research'), before = readPart(id, 'script'), sources = new Set(before.sections.flatMap((s) => s.source_ids)), materials = research.materials.filter((m) => !m.kept || sources.has(m.id)), cards = materials.map((m) => m.id);
  if (!before.sections.length) throw new AppError('not_ready', '구성이 없습니다', '구성을 먼저 만들어 주세요.');
  const template = work.options.template ?? null;
  // 이어서 할 때는 이미 쓴 대본을 다시 쓰지 않는다
  if (work.options.again || work.options.onward || template || !before.lines.length) {
    work.step('대본 작성');
    const mine = template ? before.lines.filter((l) => l.by !== 'ai') : [], structure = template && templateFor(template);
    const given = {
      title: p.title, promise: before.promise, outline: before.sections.map(({by: _, shows: __, ...s}) => s), brief: briefOf(p), opinions: opinionsOf(p), length: rangeOf(p),
      ...(template && {current: linesFor(before.lines), template: structure}),
    };
    const sectionIds = before.sections.map((s) => s.id);
    const {answer, problems, failed} = await twice(
      (note) => ask('script', message(given, {materials: cardsFor(materials), reference: lessonsText(p.reference?.lessons)}, `${template ? '템플릿의 순서에 맞춰 대본을 다시 짠다. 구간의 id는 바꾸지 않는다.' : '대본을 쓴다.'}${note}`), {project: id, signal}),
      (a) => (a.status === 'ok' ? [
        ...check.checkScript(a, rangeOf(p), cards),
        ...a.lines.filter((l) => !sectionIds.includes(l.section_id)).map((l) => `${l.id}: 없는 구간 ${l.section_id}`),
        ...sectionIds.filter((s) => !a.lines.some((l) => l.section_id === s)).map((s) => `구간 ${s}에 문장이 없다`),
        ...mine.filter((l) => !a.lines.some((x) => x.text === l.text)).map((l) => `${l.id}: 이용자가 고친 문장의 글이 없어졌다`),
      ] : []),
    );
    // 구간이 통째로 비었거나 직접 고친 문장이 빠진 대본은 쓰지 않는다
    if (failed && (sectionIds.some((s) => !answer.lines.some((l) => l.section_id === s)) || mine.some((l) => !answer.lines.some((x) => x.text === l.text)))) throw failed;
    if (answer.status === 'need_material' || !answer.lines.length) return void editPart(id, 'research', () => ({status: 'need_material' as const, missing: answer.missing}));
    if (mine.some((l) => !answer.lines.some((x) => x.text === l.text))) throw new AppError('broken', '직접 고친 문장을 지키지 못한 답이라 쓰지 않았습니다', '대본은 그대로입니다. 다시 시도해 주세요.');
    const s = readPart(id, 'script');
    if (print(s.lines) !== print(before.lines) || print(s.sections) !== print(before.sections)) throw changed('대본이');
    enough(id);
    if (before.lines.length) keepBefore(id);
    const order = answer.lines.filter((l) => sectionIds.includes(l.section_id)).sort((a, b) => sectionIds.indexOf(a.section_id) - sectionIds.indexOf(b.section_id));
    editPart(id, 'script', () => ({
      template, last_line: order.length, missing: answer.missing, notes: [...answer.notes, ...problems],
      lines: order.map((l, i) => ({...newLine(l), ...mine.find((m) => m.text === l.text), section_id: l.section_id, id: twoDigits(i + 1), source_ids: l.source_ids.filter((x) => cards.includes(x))})),
    }));
    // 문장의 번호가 새로 매겨져 앞의 장면, 음성, 검토는 맞지 않는다
    editPart(id, 'scenes', () => ({scenes: []}));
    resetHeard(id, ['effects']);
    resetAsks(id, ['scenes']);
    editPart(id, 'voice', () => ({lines: []}));
    editPart(id, 'reviews', () => ({script: null, facts: []}));
    patchProject(id, {confirmed: {...readProject(id).confirmed, script: null}});
    // 여기까지 왔으면 이어서 할 때 다시 쓰지 않는다
    work.resume('script', {});
  }
  if (await reviewScript(work)) {
    work.step('읽기 좋게 다듬기');
    await fixLines(work);
    await reviewScript(work);
  }
  await splitScenes(work);
}

const TEMPLATES: Record<string, string> = {
  time: '사건을 시간순으로: 일이 일어난 순서대로 이야기한다.', ask: '질문과 답: 구간마다 궁금한 질문을 던지고 답한다.',
  why: '원인 찾기: 결과를 먼저 보여 주고 이유를 거슬러 올라간다.', vs: '둘을 비교: 두 가지를 나란히 놓고 차이를 보여 준다.',
};
/** 남의 글이나 이전 대본에서는 구간 수, 길이의 비율, 문장의 평균 길이만 가져온다. 문장은 넘기지 않는다 */
export function shapeOf(text: string) {
  const parts = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean), all = check.letters(text), lines = sentencesOf(text);
  return {paragraphs: parts.length, shares: parts.map((x) => Math.round((check.letters(x) / all) * 100)), average: Math.round(all / Math.max(1, lines.length))};
}
function templateFor({kind, text, project}: NonNullable<Script['template']>) {
  if (TEMPLATES[kind]) return TEMPLATES[kind];
  const source = kind === 'video' ? textOfScript(readPart(project!, 'script')) : text ?? '';
  const {paragraphs, shares, average} = shapeOf(source);
  return `문단 ${paragraphs}개의 길이 비율 ${shares.join(' : ')}에 가깝게 구간의 길이를 맞추고, 문장은 평균 ${average}자로 쓴다.`;
}
export const textOfScript = (s: Script) => s.sections.map((x) => s.lines.filter((l) => l.section_id === x.id).map((l) => l.text).join('\n')).filter(Boolean).join('\n\n');

/** 대본 검토. 고칠 곳(must_fix)이 있으면 참 */
export async function reviewScript(work: Work): Promise<boolean> {
  const {project: id, signal} = work, p = readProject(id), {lines, promise} = readPart(id, 'script'), {materials} = readPart(id, 'research'), from = printScript(lines), old = readPart(id, 'reviews').script;
  const open = (r: typeof old) => r?.issues.some((i) => i.severity === 'must_fix' && i.closed === null) ?? false;
  if (old?.from === from) return open(old);
  work.step('숫자와 이름을 자료와 비교');
  const {answer, failed} = await twice(
    (note) => ask('review-script', message({title: p.title, promise, brief: briefOf(p), opinions: opinionsOf(p), script: linesFor(lines).map(({by: _, ...l}) => l)}, {materials: cardsFor(materials)}, `대본을 검토한다.${note}`), {project: id, signal}),
    (a) => check.checkReview(a, lines, materials),
  );
  // 도는 사이에 고친 문장이 있으면 옛 글을 본 검토다. 고친 문장의 지적은 버리고, 지문이 달라 다음 확정 때 다시 검토한다
  const same = new Set(readPart(id, 'script').lines.filter((l) => lines.some((x) => x.id === l.id && x.text === l.text)).map((l) => l.id)), known = new Set(lines.map((l) => l.id));
  // 검토를 끝까지 받지 못했으면 빠진 문장을 검토했다고 하지 않는다
  const facts = answer.results.find((x) => x.check_id === 'C2')?.evidence ?? [], missed = failed ? lines.filter((l) => l.kind === 'fact' && !facts.some((e) => e.target_id === l.id)).map((l) => ({target_id: l.id, reason: `AI가 이 문장을 검토하지 못했습니다(${failed.message}). 직접 확인해 주세요.`})) : [];
  const accepted = old?.issues.filter((i) => i.closed === ACCEPTED) ?? [];
  const made = editPart(id, 'reviews', () => ({script: {
    at: now(), from, results: answer.results, for_human: [...answer.for_human, ...missed],
    issues: answer.issues.filter((i) => same.has(i.target_id) || !known.has(i.target_id)).map((i) => ({...i, closed: accepted.some((x) => x.target_id === i.target_id && x.check_id === i.check_id) ? ACCEPTED : null, seen: printText(lines.find((l) => l.id === i.target_id)?.text)})),
  }})).script;
  return open(made);
}
const printText = (text: string | undefined) => (text === undefined ? null : print(text));
/** 이용자가 "그대로 사용"을 누른 지적. 문장을 고치기 전에는 다시 검토해도 되살아나지 않는다 */
export const ACCEPTED = '그대로 사용', EDITED = '문장을 고침';
export function closeIssue(id: string, at: number) {
  editPart(id, 'reviews', ({script}) => {
    if (!script?.issues[at]) throw new AppError('not_found', '없는 항목입니다', '화면을 새로 고쳐 주세요.');
    return {script: {...script, issues: script.issues.with(at, {...script.issues[at], closed: ACCEPTED})}};
  });
}

/** 고칠 곳을 한 번만 저절로 고친다. 이용자가 고친 문장은 바꾸지 않는다 */
async function fixLines({project: id, signal}: Work) {
  const p = readProject(id), {lines, promise, sections} = readPart(id, 'script'), {materials} = readPart(id, 'research'), {script: review} = readPart(id, 'reviews');
  const fix = review!.issues.filter((i) => i.severity === 'must_fix' && i.closed === null && lines.some((l) => l.id === i.target_id && l.by === 'ai'));
  if (!fix.length) return;
  const answer = await ask('script', message(
    {title: p.title, promise, outline: sections.map(({id: s, name, content, seconds}) => ({id: s, name, content, seconds})), brief: briefOf(p), opinions: opinionsOf(p), length: rangeOf(p), current: linesFor(lines), fix: fix.map(({target_id, reason, fix: how}) => ({id: target_id, reason, fix: how}))},
    {materials: cardsFor(materials)}, '지적한 문장만 고친다.',
  ), {project: id, signal});
  const cards = new Set(materials.map((m) => m.id));
  editPart(id, 'script', (s) => ({lines: s.lines.map((line) => {
    const sent = lines.find((l) => l.id === line.id), made = answer.lines.find((l) => l.id === line.id);
    // 넘길 때와 글이 다르면 그 사이 이용자가 고친 것이다
    if (!made || !fix.some((f) => f.target_id === line.id) || line.by !== 'ai' || line.text !== sent?.text) return line;
    return {...line, text: made.text, kind: made.kind, source_ids: made.source_ids.filter((x) => cards.has(x)), checked: null};
  })}));
}

/* ───────── 사실 확인 ───────── */

/** 한 번에 물을 문장 수. 많으면 검색이 얕아지고 적으면 부르는 횟수가 는다 */
const FACTS_AT_ONCE = MOST.lines;
/** 문장마다 믿을 만한 근거 주소를 찾아 판정한다. 끝난 묶음은 저장해 두고, 이어서 하면 남은 문장만 한다 */
export async function runFacts(work: Work) {
  const {project: id, signal} = work, {lines} = readPart(id, 'script'), {materials, pages} = readPart(id, 'research'), only = work.options.lines && new Set(work.options.lines);
  const {issues} = readPart(id, 'reviews').script ?? {issues: []}, done = readPart(id, 'reviews').facts;
  const todo = lines.filter((l) => (only ? only.has(l.id) : needOf(l, materials, issues) !== null && !factOf(l, lines, materials, done)));
  const urlOf = (m: Material) => pages.find((p) => p.id === m.page_id)?.url ?? null, script = lines.filter((l) => l.kind !== 'opinion').map(({id: line, text}) => ({id: line, text}));
  // 자료 카드의 주소는 조사할 때 프로그램이 열어 본 것이다
  const known = new Set(pages.flatMap((p) => (p.url && p.state === 'ok' ? [addressOf(p.url)] : [])));
  for (let at = 0; at < todo.length; at += FACTS_AT_ONCE) {
    work.step('문장마다 근거 찾기', at, todo.length);
    if (only) work.resume('facts', {lines: todo.slice(at).map((l) => l.id)});
    const group = todo.slice(at, at + FACTS_AT_ONCE), cited = new Set(group.flatMap((l) => l.source_ids)), seen = new Set<string>(), texts = new Map<string, Awaited<ReturnType<typeof readPage>> | null>();
    const cards = materials.filter((m) => cited.has(m.id) && urlOf(m)).map((m) => ({url: urlOf(m), publisher: m.publisher, published: m.published, source_type: m.source_type, claim: m.claim, quote: m.quote}));
    const first = await ask('fact-check', message({script, check: group.map(({id: line, text}) => ({id: line, text}))}, {materials: cards}, '문장마다 사실을 확인한다.'), {project: id, signal, seen, queries: group.map((l) => l.text)});
    /** 검색 결과나 자료 카드에 없던 주소는 버리고, 페이지를 열어 대목이 있는지 본다 */
    const verify = async (answers: typeof first.lines) => new Map(await Promise.all(group.flatMap((line) => {
      const [a, ...more] = answers.filter((x) => x.id === line.id);
      // 한 문장에 답이 둘이면 어느 쪽도 믿지 않는다
      return !a ? [] : [{line, a: more.length ? {...a, verdict: 'unsure' as const, fix: null, reason: 'AI가 이 문장을 두 번 판정했습니다. 근거를 보고 직접 확인해 주세요.', sources: [a, ...more].flatMap((x) => x.sources)} : a}];
    }).map(async ({line, a}) => {
      // http는 조사할 때 열어 본 주소만 받는다
      const real = a.sources.filter((s) => z.url().safeParse(s.url).success && (known.has(addressOf(s.url)) ? /^https?:\/\//.test(s.url) : /^https:\/\//.test(s.url) && seen.has(addressOf(s.url))));
      const sources = await Promise.all(real.slice(0, 3).map(async (s) => {
        // 낱말 하나만 옮긴 것은 근거로 보지 않는다
        if (check.letters(s.quote) < 8) return {...s, verified: false};
        // 조사할 때 원문과 비교한 카드. 이 문장에 연결된 것만 인정한다
        if (materials.some((m) => line.source_ids.includes(m.id) && addressOf(urlOf(m) ?? '') === addressOf(s.url) && check.within(s.quote, m.quote))) return {...s, verified: true};
        if (!texts.has(s.url)) texts.set(s.url, await readPage(s.url, signal).catch((e: unknown) => { signal.throwIfAborted(); if (!(e instanceof AppError)) throw e; return null; }));
        return {...s, verified: check.within(s.quote, texts.get(s.url)?.text ?? '')};
      }));
      return [a.id, {...a, sources}] as const;
    })));
    const found = await verify(first.lines), checked = (line: Line) => found.get(line.id)?.sources.some((s) => s.verified) ?? false, solid = (line: Line) => found.get(line.id)?.sources.some(isSolid) ?? false;
    // 검색 결과에는 페이지의 글이 그대로 나오지 않는다. 믿을 만한 곳의 대목을 찾지 못한 문장만 받아 온 글을 주고 한 번 더 묻는다
    const again = group.filter((l) => !solid(l)), urls = new Set(again.flatMap((l) => found.get(l.id)?.sources.filter((s) => !s.verified && !check.isWeak(s)).map((s) => s.url) ?? [])), read = [...texts].flatMap(([url, page]) => (page && urls.has(url) ? [{url, title: page.title, text: page.text}] : [])).slice(0, MOST.pages);
    if (read.length) {
      work.step('근거의 원문과 비교', at, todo.length);
      const second = await ask('fact-check', message({script, check: again.map(({id: line, text}) => ({id: line, text}))}, {materials: cards, pages: read}, '받아 온 페이지의 글로 다시 판정한다. 대목을 글자 그대로 옮긴다.'), {project: id, signal, closed: true});
      for (const [line, answer] of await verify(second.lines)) {
        // 두 번째에도 확인하지 못했으면 처음에 찾은 근거를 버리지 않는다
        if (again.some((l) => l.id === line) && (answer.sources.some((s) => s.verified) || !found.get(line)?.sources.some((s) => s.verified))) found.set(line, answer);
      }
      first.notes.push(...second.notes);
    }
    const made = group.map((l): Fact => {
      const a = found.get(l.id), base = {line_id: l.id, from: printFact(l, lines, materials), at: now()};
      if (!a) return {...base, verdict: 'unsure', reason: 'AI가 이 문장의 답을 주지 않았습니다.', fix: null, sources: []};
      const {id: _, ...rest} = a, sources = a.sources.toSorted((x, y) => Number(isSolid(y)) - Number(isSolid(x)) || Number(y.verified) - Number(x.verified)).slice(0, 2);
      if (a.verdict === 'right' && !checked(l)) return {...base, ...rest, sources, verdict: 'unsure', fix: null, reason: sources.length ? '찾은 주소를 열어 보았지만 같은 내용의 글을 확인하지 못했습니다.' : '근거로 쓸 수 있는 주소를 찾지 못했습니다.'};
      return {...base, ...rest, sources};
    });
    editPart(id, 'reviews', ({facts}) => ({facts: [...facts.filter((f) => !group.some((l) => l.id === f.line_id)), ...made]}));
    for (const note of first.notes) work.log(note);
  }
  work.step('사실 확인', todo.length, todo.length);
}

/** 화면에 보인 문장 가운데 한꺼번에 확인해도 되는 것만 확인한다. 화면이 본 뒤에 바뀐 문장은 빠진다 */
export function checkLines(id: string, sent: string[]): number {
  const ready = new Set(viewOf(partsOf(readProject(id))).lines.filter((l) => l.ready && sent.includes(l.id)).map((l) => l.id));
  if (!ready.size) throw new AppError('not_ready', '한꺼번에 확인할 수 있는 문장이 없습니다', '문장마다 근거를 보고 확인해 주세요.');
  editPart(id, 'script', (s) => ({lines: s.lines.map((l) => (ready.has(l.id) ? {...l, checked: checkedPrint(id, l)} : l))}));
  return ready.size;
}

/* ───────── 문장 고치기 ───────── */

type Sent = Pick<Line, 'id' | 'section_id' | 'text' | 'source_ids' | 'checked' | 'read_as' | 'gap' | 'gap_was'>;

export function saveLines(id: string, from: string, sent: Sent[]) {
  const {materials} = readPart(id, 'research'), cards = new Set(materials.map((m) => m.id)), edited: string[] = [];
  const made = editPart(id, 'script', (s) => {
    if (print(s.lines) !== from) throw new AppError('changed', '다른 곳에서 대본이 바뀌었습니다', '바뀐 대본을 확인한 뒤 다시 고쳐 주세요.');
    const sections = new Set(s.sections.map((x) => x.id));
    if (new Set(sent.map((l) => l.id)).size !== sent.length || sent.some((l) => !(sections.has(l.section_id) || s.lines.some((x) => x.section_id === l.section_id)) || !l.text.trim())) throw new AppError('bad_input', '보낸 대본의 형식이 올바르지 않습니다', '화면을 새로 고쳐 주세요.');
    // 지웠거나 되살린 문장의 지적도 함께 닫고 연다
    edited.push(...s.lines.filter((l) => !sent.some((x) => x.id === l.id)).map((l) => l.id));
    return {last_line: Math.max(s.last_line, ...[...s.lines, ...sent].map((l) => Number(l.id) || 0)), lines: sent.map((l): Line => {
      const old = s.lines.find((x) => x.id === l.id), text = l.text.replace(/\s+/g, ' ').trim(), source_ids = l.source_ids.filter((x) => cards.has(x));
      if (old && old.text === text) return {...old, ...l, text, source_ids};
      edited.push(l.id);
      // 숫자가 있으면 확인할 문장이다. 숫자도 근거도 없으면 이용자의 말이다
      return {...l, ...(old?.gap_was !== undefined && old.gap === l.gap && {gap_was: old.gap_was}), text, source_ids, by: 'user', kind: /\d/.test(text) || source_ids.length ? 'fact' : old?.kind === 'opinion' ? 'opinion' : 'link', read_as: old && old.read_as === l.read_as ? null : l.read_as};
    })};
  });
  if (edited.length) editPart(id, 'reviews', ({script}) => ({script: script && {...script, issues: script.issues.map((i) => {
    if (!edited.includes(i.target_id)) return i;
    // 지적받은 글로 돌아왔으면 다시 연다
    return {...i, closed: i.seen !== null && i.seen === printText(made.lines.find((l) => l.id === i.target_id)?.text) ? null : EDITED};
  })}}));
  return made;
}
export const checkedPrint = (id: string, line: Pick<Line, 'text' | 'source_ids'>) => printCheck(line, readPart(id, 'research').materials);

export async function lineHelp(id: string, lineId: string, job: 'rewrite' | 'shorter' | 'longer' | 'easier' | 'tone' | 'free' | 'hooks' | 'continue', request?: string) {
  const p = readProject(id), {lines, promise} = readPart(id, 'script'), {materials} = readPart(id, 'research'), at = lines.findIndex((l) => l.id === lineId), line = lines[at];
  if (!line) throw new AppError('not_found', '없는 문장입니다', '화면을 새로 고쳐 주세요.');
  const cards = new Set(materials.map((m) => m.id));
  const given = {job, line: linesFor([line])[0], before: lines.slice(Math.max(0, at - 2), at).map((l) => l.text), after: lines.slice(at + 1, at + 3).map((l) => l.text), promise, opinions: [...opinionsOf(p), ...(p.brief ? [`말투와 분위기: ${p.brief.tone.value}`] : [])], request, ...(job === 'tone' && {tone: '친구에게 들려주듯 친근한 말투'})};
  const {answer, failed} = await twice(
    (note) => ask('line', message(given, {materials: cardsFor(materials)}, `${job} 일을 한다.${note}`), {project: id}),
    (a) => [...(a.options.length ? [] : ['제안이 없다']), ...a.options.filter((o) => (o.kind === 'fact' || /\d/.test(o.text)) && !o.source_ids.some((x) => cards.has(x))).map((o) => `사실인데 출처가 없다: ${o.text}`)],
  );
  if (failed && !answer.options.length) throw failed;
  if (!answer.options.length) throw new AppError('broken', answer.note ?? 'AI가 제안을 만들지 못했습니다', '다르게 요청해 보세요.');
  return {...answer, options: answer.options.map((o) => ({...o, source_ids: o.source_ids.filter((x) => cards.has(x))}))};
}

/* ───────── 대본 붙여넣기 ───────── */

const DATE = /^\d{1,4}\.$/, SHORT = /^(?:(?:[A-Za-z]\.)+|(?:Mr|Mrs|Ms|Dr|St|vs|No|Inc|Jr|Sr|Prof)\.)$/i;
/** 말한 것을 옮기는 말이 뒤따르면 문장이 끝난 것이 아니다: "왜 그래?" 라고 */
const QUOTING = /^\s*(?:이?라고|이?라는|이?라며|하고|하며)/;
/** 문장으로 나눈다. 글자는 하나도 바꾸거나 빼지 않는다. 날짜, 주소, 약자에서는 끊지 않는다 */
function sentencesOf(text: string): string[] {
  return text.split(/\n+/).filter((row) => /[\p{L}\p{N}]/u.test(row)).flatMap((row) => {
    const out: string[] = [];
    let from = 0;
    for (const m of row.matchAll(/([.!?…]+)(["'”’)\]]*)/g)) {
      const end = m.index + m[0].length, rest = row.slice(end), so = row.slice(from, end), word = so.trimStart().split(/\s/).at(-1)!;
      const after = /^\s/.test(rest) || (!m[2] && /[가-힣]$/.test(so.slice(0, -m[0].length)) && /^["'“‘]?[가-힣]/.test(rest));
      if (!rest.trim() || !after || QUOTING.test(rest) || DATE.test(word) || SHORT.test(word) || !/[\p{L}\p{N}]/u.test(so)) continue;
      // 뒤에 글자가 없으면("네. ...") 앞 문장에 붙여 둔다
      if (!/[\p{L}\p{N}]/u.test(rest)) break;
      out.push(so.trim());
      from = end;
    }
    return [...out, row.slice(from).trim()];
  });
}
/** 문장을 고칠 때와 같은 한도. 넘으면 나중에 저장이 막히므로 처음에 알린다 */
export const MOST_LINES = 600, LONGEST_LINE = 1000;

export function pasteScript(id: string, text: string) {
  const parts = text.replace(/\r/g, '').split(/\n\s*\n/).map(sentencesOf).filter((x) => x.length), p = readProject(id), total = check.letters(text);
  if (!parts.length) throw new AppError('bad_input', '대본이 비어 있습니다', '대본을 붙여넣어 주세요.');
  const all = parts.flat(), long = all.find((x) => x.length > LONGEST_LINE);
  if (all.length > MOST_LINES) throw new AppError('bad_input', `문장이 ${all.length}개입니다. ${MOST_LINES}개까지 넣을 수 있습니다`, '대본을 나눠 영상을 여러 개로 만들어 주세요.');
  if (long) throw new AppError('bad_input', `"${long.slice(0, 20)}…" 문장이 ${LONGEST_LINE.toLocaleString('ko')}자를 넘습니다`, '마침표나 줄바꿈으로 문장을 나눠 주세요.');
  if (readPart(id, 'script').lines.length) keepBefore(id);
  let n = 0;
  editPart(id, 'script', () => ({
    titles: [], promise: '', outline_from: null, template: null, last_line: all.length, missing: [], notes: [],
    sections: parts.map((x, i) => ({id: `s${i + 1}`, name: `구간 ${i + 1}`, content: '', seconds: Math.round((check.letters(x.join('')) / total) * p.target_seconds), source_ids: [], shows: [], by: 'user' as const})),
    lines: parts.flatMap((x, i) => x.map((t) => newLine({id: twoDigits(++n), section_id: `s${i + 1}`, kind: /\d/.test(t) ? 'fact' : 'link', text: t, source_ids: []}, 'pasted'))),
  }));
  editPart(id, 'scenes', () => ({scenes: []}));
  resetHeard(id, ['effects', 'sections']);
  resetAsks(id, ['scenes', 'sections']);
  editPart(id, 'voice', () => ({lines: []}));
  editPart(id, 'reviews', () => ({script: null}));
  return patchProject(id, {pasted: true, confirmed: {...p.confirmed, script: null}, ...(!p.topic.trim() && {topic: parts[0]![0]!.slice(0, 100)})});
}

/* ───────── 확정 ───────── */

/** 고칠 곳 0, 근거 없는 숫자 0, 사실 확인을 모두 마쳐야 한다. 못 하면 까닭을 알린다 */
export function confirmScript(id: string) {
  const p = readProject(id), {lines} = readPart(id, 'script'), {materials} = readPart(id, 'research'), issues = readPart(id, 'reviews').script?.issues ?? [];
  const needs = lines.map((l) => needOf(l, materials, issues)), count = (x: string) => needs.filter((n) => n === x).length;
  const loose = issues.filter((i) => i.severity === 'must_fix' && i.closed === null && !lines.some((l) => l.id === i.target_id)).length;
  const left = [[count('source'), '근거가 없는 문장'], [count('fix') + loose, '수정할 곳'], [count('check'), '사실 확인을 하지 않은 문장']].filter(([n]) => n).map(([n, name]) => `${name} ${n}개`);
  if (!lines.length) left.push('대본이 비어 있음');
  if (left.length) throw new AppError('not_ready', `아직 확정할 수 없습니다: ${left.join(', ')}`, '남은 문장을 확인해 주세요.');
  return patchProject(id, {confirmed: {...p.confirmed, script: {at: now(), from: printScript(lines)}}});
}

/** 유튜브 설명 글. 처음 쓴 것은 저장하고, 있으면 제안으로만 돌려준다 */
export async function writePublish(id: string, signal?: AbortSignal) {
  const {title, target_seconds, origin} = readProject(id), {promise, lines} = readPart(id, 'script'), from = printScript(lines);
  const {description, title_fix, title_reason} = await ask('publish', message({title, promise, seconds: target_seconds, ...(origin && {shorts: {from: origin.title}})}, {script: lines.map((l) => l.text).join('\n')}, '이 대본의 유튜브 설명 글을 쓴다.'), {project: id, signal});
  const made = {description: description.trim(), first: description.trim(), title_fix: title_fix?.trim().slice(0, 100) || null, title_reason, by: 'ai' as const, from};
  if (!readProject(id).publish) patchProject(id, {publish: made});
  return made;
}

/* ───────── 장면 나누기 ───────── */

type Scene = Scenes['scenes'][number];
/** 찾을 곳. 자동이면 API 키가 있는 곳을 모두 쓴다 */
export const sourcesOf = ({sources}: Asks): Source[] => (sources === 'auto' ? ['commons', 'nasa', ...(pixabayKey() ? ['pixabay' as const] : [])] : sources);
export const AT_ONCE = 30;
/** 두 번 시켜도 분위기를 찾을 조건이나 검색어에 넣었으면 뺀다. about은 주제와 그 장면의 대사다. 거기에 나오는 낱말은 남긴다 */
export function withoutMood<T extends {must_match: string[]; prefer: string[]; queries: {source: Source; q: string}[]}>(x: T, mood: string | undefined, about: string): T {
  const off = x.must_match.filter((t) => check.isMood(t, mood, about)), must_match = x.must_match.filter((t) => !off.includes(t));
  const queries = x.queries.map((q) => ({...q, q: check.plainQuery(q.q, mood, about)})).filter((q) => q.q), first = x.queries[0];
  // 검색어가 모두 분위기였으면 찾을 조건의 첫 낱말로 찾는다
  return {...x, must_match, prefer: [...x.prefer, ...off], queries: !queries.length && first && must_match[0] ? [{...first, q: must_match[0]}] : queries};
}

/** 글이 바뀐 문장만 다시 나눈다. 이어 붙인 글이 그대로면 두고, 지워진 문장의 장면은 되돌릴 때를 위해 남긴다 */
export async function splitScenes(work: Work) {
  const {project: id, signal} = work, p = readProject(id), {lines} = readPart(id, 'script'), {materials} = readPart(id, 'research'), asks = readPart(id, 'asks'), pace = averageSeconds(p);
  const todo = lines.filter((l) => !scenesOf(l, readPart(id, 'scenes').scenes)), groups: Line[][] = [];
  let size = Infinity;
  for (const l of todo) {
    const count = Math.max(1, check.letters(l.text) / (pace * CHARS_PER_SECOND));
    if (size + count > AT_ONCE) { groups.push([]); size = 0; }
    groups.at(-1)!.push(l);
    size += count;
  }
  const sources = sourcesOf(asks);
  for (const [i, group] of groups.entries()) {
    work.step('장면 나누기', i, groups.length);
    const first = lines.findIndex((l) => l.id === group[0]!.id), near = readPart(id, 'scenes').scenes.filter((s) => lines.slice(Math.max(0, first - 2), first).some((l) => l.id === s.line_id)).map((s) => s.shows);
    const {answer, failed} = await twice(
      (note) => ask('shots', message(
        {pace: {seconds: pace, letters: Math.round(pace * CHARS_PER_SECOND)}, sources, reference_ok: asks.reference_ok || pixabayKey() !== null, mood: p.brief?.tone.value, lines: group.map(({id: l, kind, text, source_ids}) => ({id: l, kind, text, source_ids}))},
        {materials: cardsFor(materials), found: mediaFor(usable(id), true), /** 배울 점 가운데 장면을 나누는 데 쓸 것만 */ reference: lessonsText(p.reference?.lessons.filter((l) => l.part === 'pace'))}, `문장을 장면으로 나누고 장면마다 보여 줄 것을 정한다.${near.length ? ` 바로 앞 장면의 화면: ${near.join(' / ')}` : ''}${note}`), {project: id, signal}),
      (a) => check.checkShots(a, group, materials, p.brief?.tone.value, p.topic),
    );
    editPart(id, 'scenes', ({scenes}) => {
      const now = new Map(readPart(id, 'script').lines.map((l) => [l.id, l.text])), done = new Map<string, Scene[]>();
      for (const line of group) {
        // 나누는 사이에 이용자가 고친 문장은 다음에 다시 나눈다
        if (now.get(line.id) !== line.text) continue;
        let parts = answer.phrases.filter((x) => x.line_id === line.id);
        if (!parts.length) continue;
        // 두 번 해도 글이 어긋나면 나누지 않고 한 장면으로 둔다
        if (parts.map((x) => x.text).join('').replace(/\s/g, '') !== line.text.replace(/\s/g, '')) parts = [{...parts[0]!, text: line.text}];
        done.set(line.id, parts.map((x) => withoutMood(x, p.brief?.tone.value, `${p.topic}\n${line.text}`)).map((x, n) => ({
          ...x, id: `${line.id}${String.fromCharCode(97 + n)}`, queries: x.queries.filter((q) => sources.includes(q.source)), from: print(line.text), by: 'ai',
          asked: null, candidates: [], pick: null, first_pick: null, pick_by: null, pick_from: null, sure: false, reason: '', kept: null, reviewed: null,
          motion: null, transition: null, look: null, shift: 0, start: 0, focus: null, mark: null, insert: null, order: null, caption: {text: null, split: null, breaks: [null, null]},
        })));
      }
      const order = [...now.keys()], rest = scenes.filter((s) => !done.has(s.line_id));
      return {scenes: [...rest, ...[...done.values()].flat()].map((s, at) => ({s, at, line: order.indexOf(s.line_id)})).sort((a, b) => (a.line < 0 ? 1e9 : a.line) - (b.line < 0 ? 1e9 : b.line) || a.at - b.at).map((x) => x.s)};
    });
    // 받은 장면은 남기고 멈춘다. 이어서 하면 빠진 문장만 나눈다
    if (failed && group.some((l) => !answer.phrases.some((x) => x.line_id === l.id))) throw failed;
  }
}


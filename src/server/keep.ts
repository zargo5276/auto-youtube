import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {crc32} from 'node:zlib';
import {own} from './account.ts';
import {AppError, FULL, isFull, KEEP, KEPT, projectDir, readFilm, readProject, rename, safeName, SERVER_MODE, writeJson} from './files.ts';
import {z} from 'zod';
import {chapterText} from '../chapters.ts';
import {VOICE_NOTE, voiceIn} from '../my-voice.ts';
import type {FilmFile} from '../schema.ts';
import {scratchOf} from './scratch.ts';
import {chaptersIn, creditsOf, creditText, factOf, partsOf, timelineOf, viewOf} from './view.ts';
import {voiceFile} from './voice.ts';

/** 완성한 영상과 그 영상에 쓴 자료, 대본, 음성, 출처, 근거를 사람이 알아볼 이름으로 한 폴더에 모은다 */

/**
 * 우리가 넣은 것의 목록. film은 어느 영상을 모은 것인지, sha는 우리가 쓴 내용의 지문이다(쓰는 동안에는 앞의 것과 새것 둘).
 * partial은 완성한 뒤에 내용을 고친 영상이라 영상, 자막, 출처만 모았다는 뜻이다
 */
const Kept = z.strictObject({
  film: z.strictObject({from: z.string(), made: z.string()}).nullable(), partial: z.boolean(), bytes: z.number(), files: z.array(z.strictObject({name: z.string(), sha: z.array(z.string())})),
  error: z.strictObject({made: z.string(), message: z.string(), next: z.string()}).nullable(),
});
type Kept = z.infer<typeof Kept>;
const listOf = (dir: string) => path.join(dir, 'render', KEPT);
const readKept = (dir: string): Kept => { try { return Kept.parse(JSON.parse(fs.readFileSync(listOf(dir), 'utf8'))); } catch { return {film: null, partial: false, bytes: 0, files: [], error: null}; } };
const isOf = ({film}: Kept, now: FilmFile) => film?.made === now.made && film.from === now.from;
/** 완성 화면에 보일 것. 이 영상을 모은 것이 아니면 크기와 partial은 비운다 */
export function keptOf(id: string, film: FilmFile) {
  const saved = readKept(projectDir(id)), done = isOf(saved, film);
  return {bytes: done ? saved.bytes : null, partial: done && saved.partial, error: saved.error?.made === film.made ? {message: saved.error.message, next: saved.error.next} : null};
}

const bytesOf = (text: string) => Buffer.from(`\ufeff${text.replace(/\n/g, '\r\n')}`);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

type Put = {name: string} & ({file: string} | {text: string});
/** all이 아니면 영상을 만들 때 함께 남긴 것만. 그 뒤에 바뀐 대본과 자료는 이 영상의 것이라고 할 수 없다 */
function contentsOf(id: string, film: FilmFile, all: boolean): Put[] {
  const project = readProject(id), parts = partsOf(project), view = viewOf(parts), dir = projectDir(id), {script, research, media, reviews} = parts, {timeline: {scenes}} = timelineOf(parts, view);
  const title = safeName(project.title, 60, true) || '영상', digits = Math.max(2, String(Math.max(scenes.length, script.lines.length)).length), number = (n: number) => String(n).padStart(digits, '0');
  /** 같은 자료를 여러 장면에 썼으면 파일은 하나고 이름에 장면을 모두 적는다 */
  const used = new Map<string, number[]>();
  scenes.forEach((s, i) => { for (const m of [s.pick, s.insert?.media]) if (m) used.set(m, [...new Set([...(used.get(m) ?? []), i + 1])]); });
  const pictures = [...used].flatMap(([m, at]): Put[] => {
    const found = media.media.find((x) => x.id === m), file = found?.file ? path.join(dir, 'assets', found.file) : found?.thumb ? path.join(dir, 'thumbs', found.thumb) : null;
    if (!found || !file) return [];
    // 자료의 제목은 외국어가 많다. 고른 장면에 무엇을 보이려 했는지가 알아보기 쉽다
    const about = parts.scenes.scenes.find((s) => s.id === scenes[at[0]! - 1]!.id && s.pick === m)?.shows ?? found.title, shown = at.length > 6 ? `${at.slice(0, 6).map(number).join(',')} 외` : at.map(number).join(',');
    return [{name: `자료/${shown} ${safeName(about, 40, true)}${path.extname(file)}`, file}];
  });
  // 올린 그대로와 이용 허락의 증명을 함께 둔다. 이 폴더는 혼자 보관하는 것이다. 음원만 따로 나눠 주지 않는다
  const taken = new Set((film.credits ?? []).map((c) => c.id)), heard = parts.sounds.sounds.filter((s) => taken.has(s.id)).flatMap((s): Put[] => {
    const at = (name: string) => path.join(dir, 'sounds', name), name = `${s.kind === 'music' ? '음악' : '효과음'}/${safeName([s.title, s.author].filter(Boolean).join(' - '), 60, true) || s.id}`;
    return [{name: `${name}${path.extname(s.original)}`, file: at(s.original)}, ...(s.proof ? [{name: `${name} 이용 허락${path.extname(s.proof)}`, file: at(s.proof)}] : [])].filter((x) => fs.existsSync(x.file));
  });
  const sectioned = script.lines.map((l, i) => { const {start} = view.lines[i]!, head = l.section_id === script.lines[i - 1]?.section_id ? '' : `\n[${script.sections.find((s) => s.id === l.section_id)?.name ?? '구간'}]\n`; return `${head}${clock(start)}  ${l.text}`; });
  const KINDS = {public: '공공기관', official: '공식 사이트', academic: '학술 자료', encyclopedia: '백과사전', news: '언론', other: '그 밖'};
  const proof = script.lines.flatMap((l, i) => {
    const cards = research.materials.filter((m) => l.source_ids.includes(m.id)), fact = factOf(l, script.lines, research.materials, reviews.facts);
    if (!cards.length && !fact) return [];
    const origins = [
      ...cards.map((m) => { const page = research.pages.find((p) => p.id === m.page_id); return [`  대본을 쓸 때 본 자료: ${[m.publisher, page?.title].filter(Boolean).join(', ')}`, page?.url, m.quote, m.quote_ko]; }),
      ...(fact?.sources ?? []).map((s) => [`  사실 확인에서 찾은 근거(${KINDS[s.kind]}): ${[s.publisher, s.title].filter(Boolean).join(', ')}${s.verified ? '' : ' - 이 주소에서 같은 글을 찾지 못함'}`, s.url, s.quote, s.quote_ko]),
    ].map(([head, ...rest]) => [head, ...rest.filter(Boolean).map((x) => `    ${x!.replace(/\s*\n\s*/g, ' ')}`)].join('\n'));
    return [`${i + 1}. ${l.text}\n  ${l.checked ? '확인 완료' : '확인하지 않음'}${fact ? `, AI 판정: ${{right: '맞음', wrong: '다름', unsure: '확인 못 함'}[fact.verdict]}. ${fact.reason}` : ''}\n${origins.join('\n')}`];
  });
  const chapters = project.format === 'short' ? '' : chapterText(project.chapters, chaptersIn(parts, view, film), film.seconds);
  const credits = creditText(film.credits ?? creditsOf(parts, view)), made: Put[] = [
    {name: `${title}.mp4`, file: path.join(dir, 'render', 'film.mp4')}, {name: `${title}.srt`, file: path.join(dir, 'render', 'film.srt')}, {name: '자료 출처.txt', text: `${credits}\n`},
  ];
  return !all ? made : [
    ...made, {name: '대본.txt', text: `${project.title}\n${sectioned.join('\n')}\n`},
    {name: '사실 확인 근거.txt', text: `${project.title}\n\n${proof.join('\n\n') || '확인할 사실이 없는 대본입니다.'}\n`},
    ...(project.publish ? [{name: '업로드 설명.txt', text: `${project.title}\n\n${[project.publish.description, chapters, VOICE_NOTE[voiceIn(film, project.voice)], credits].filter(Boolean).join('\n\n')}\n`}] : []),
    ...pictures, ...heard, ...script.lines.map((l, i): Put => ({name: `음성/${number(i + 1)} ${safeName(l.text, 40, true)}.wav`, file: voiceFile(id, l.id)})),
  ];
}

/* ───────── 모으기 ───────── */

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
async function hashOf(file: string) { const h = createHash('sha256'); for await (const chunk of fs.createReadStream(file, {highWaterMark: 1 << 20})) h.update(chunk as Buffer); return h.digest('hex'); }
const typeOf = (file: string) => { const s = fs.statSync(file, {throwIfNoEntry: false}); return !s ? null : s.isFile() ? 'file' : 'other'; };

/**
 * 폴더를 지금 영상에 맞춘다. 이용자가 편집할 파일이라 모두 복사하고, 원본과 이어 두지 않는다.
 * 우리가 쓴 뒤로 내용이 그대로인 파일만 바꾸거나 치운다. 이용자가 고쳤거나 직접 넣은 것이 그 이름에 있으면 새것을 " (2)"로 쓴다.
 * 완성한 뒤에 내용을 고쳤으면 완성할 때 모아 둔 것을 그대로 두고, 모아 둔 것이 없으면 영상과 함께 남아 있는 것(영상, 자막, 출처)만 모은다
 */
async function gather(id: string, film: FilmFile): Promise<{folder: string; names: string[]}> {
  const dir = projectDir(id), /** 모아 둔 것은 언제든 다시 모을 수 있어 임시 디스크를 쓰면 거기에 둔다 */ folder = path.join(scratchOf(id) ?? dir, KEEP), at = (name: string) => path.join(folder, name), saved = readKept(dir), now = viewOf(partsOf(readProject(id))), same = film.from === now.film.from || film.from === now.film_was;
  // 임시 디스크를 쓰기 전에 모아 둔 사본은 볼륨만 차지한다. 이 PC에서는 이용자가 편집하는 폴더라 그대로 둔다
  if (SERVER_MODE && folder !== path.join(dir, KEEP)) fs.rmSync(path.join(dir, KEEP), {recursive: true, force: true});
  if (!same && isOf(saved, film)) {
    const names = saved.files.map((f) => f.name).filter((name) => typeOf(at(name)) === 'file');
    if (names.length) return {folder, names};
  }
  // 모으는 사이에 폴더를 직접 옮겼으면 되살리지 않고 멈춘다. 쓰기 바로 앞에서 projectDir을 다시 부른다
  const ours = new Map(saved.files.map((f) => [f.name.toLowerCase(), new Set(f.sha)])), write = (files: Kept['files'], more: Partial<Kept>) => writeJson(listOf(projectDir(id)), {...saved, error: null, ...more, files} satisfies Kept);
  for (const f of saved.files) fs.rmSync(`${at(f.name)}.part`, {force: true});
  const isOurs = async (name: string) => { const known = ours.get(name.toLowerCase()); return known !== undefined && typeOf(at(name)) === 'file' && known.has(await hashOf(at(name))); };

  // 먼저 이름을 모두 정하고 목록에 적는다. 쓰다가 꺼져도 다음에 우리 파일인지 안다
  const taken = new Set<string>(), plan: {put: Put; name: string; sha: string}[] = [];
  for (const put of contentsOf(id, film, same)) {
    const sha = 'file' in put ? await hashOf(put.file) : hash(bytesOf(put.text));
    let name = put.name;
    for (let n = 2; taken.has(name.toLowerCase()) || (typeOf(at(name)) !== null && !(await isOurs(name))); n++) name = put.name.replace(/(\.\w+)$/, ` (${n})$1`);
    taken.add(name.toLowerCase());
    plan.push({put, name, sha});
  }
  const next = plan.map(({name, sha}) => ({name, sha: [sha]})), old = saved.files.filter((f) => !taken.has(f.name.toLowerCase()));
  write([...old, ...next.map((f) => ({...f, sha: [...new Set([...f.sha, ...(ours.get(f.name.toLowerCase()) ?? [])])]}))], {});
  for (const f of old) if (await isOurs(f.name)) fs.rmSync(at(f.name));
  let bytes = 0;
  for (const {put, name, sha} of plan) {
    const to = at(name);
    if (typeOf(to) === null || await hashOf(to) !== sha) {
      projectDir(id);
      fs.mkdirSync(path.dirname(to), {recursive: true});
      if ('file' in put) await fs.promises.copyFile(put.file, `${to}.part`); else fs.writeFileSync(`${to}.part`, bytesOf(put.text));
      rename(`${to}.part`, to);
    }
    bytes += fs.statSync(to).size;
  }
  write(next, {film: {from: film.from, made: film.made}, partial: !same, bytes});
  return {folder, names: next.map((f) => f.name)};
}

const turns = new Map<string, Promise<unknown>>();
/** 한 영상은 한 번에 하나씩 모은다. 실패하면 까닭을 적어 완성 화면에 보인다 */
export function keepFilm(id: string) {
  const run = async () => {
    const film = readFilm(id), dir = projectDir(id);
    if (!film) throw new AppError('not_found', '만든 영상이 없습니다', '영상 만들기를 먼저 눌러 주세요.');
    return gather(id, film).catch((e: unknown) => {
      const why = e instanceof AppError ? e : isFull(e) ? FULL
        : ['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '') ? new AppError('busy', '저장 폴더의 파일이 다른 프로그램에 열려 있습니다', '그 프로그램을 닫고 다시 모아 주세요.')
        : new AppError('broken', '저장 폴더에 파일을 모으지 못했습니다', `프로젝트 폴더의 “${KEEP}”을 확인하고 다시 모아 주세요.`);
      if (why !== e) console.error(e);
      try { writeJson(listOf(projectDir(id)), {...readKept(dir), error: {made: film.made, message: why.message, next: why.next}} satisfies Kept); } catch (x) { console.error(x); }
      throw why;
    });
  };
  const key = own(id), turn = (turns.get(key) ?? Promise.resolve()).then(run, run);
  turns.set(key, turn);
  return turn;
}

/* ───────── ZIP ───────── */

const LARGEST = 2 ** 32 - 2 ** 20;
/** ZIP의 옛 양식은 4GB까지다 */
export function assertZip(folder: string, names: string[]) {
  if (names.reduce((n, name) => n + fs.statSync(path.join(folder, name)).size + 1000, 0) > LARGEST) throw new AppError('not_ready', '파일이 4GB를 넘어 하나로 묶을 수 없습니다', '저장 폴더 열기를 눌러 폴더째 복사해 주세요.');
}
/** 사진과 영상은 이미 압축된 것이라 다시 누르지 않고 묶기만 한다. 그래서 따로 부품이 필요 없다 */
export async function zipOf(folder: string, names: string[], root: string, /** 다 보냈거나 끊겼을 때 한 번 */ done: () => void = () => {}) {
  const day = (t: Date) => ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate(), time = (t: Date) => (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1);
  const files: {file: string; size: number; head: Buffer; entry: Buffer}[] = [];
  let at = 0;
  for (const name of names) {
    const file = path.join(folder, name), {size, mtime} = await fs.promises.stat(file), label = Buffer.from(`${root}/${name}`);
    let crc = 0;
    for await (const chunk of fs.createReadStream(file, {highWaterMark: 1 << 20})) crc = crc32(chunk as Buffer, crc);
    // 판 20, 이름은 UTF-8(0x0800), 압축하지 않음(0)
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0); shared.writeUInt16LE(0x0800, 2); shared.writeUInt16LE(time(mtime), 6); shared.writeUInt16LE(day(mtime), 8);
    shared.writeUInt32LE(crc, 10); shared.writeUInt32LE(size, 14); shared.writeUInt32LE(size, 18); shared.writeUInt16LE(label.length, 22);
    const head = Buffer.concat([Buffer.from('PK\x03\x04'), shared, label]), tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    files.push({file, size, head, entry: Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), shared, tail, label])});
    at += head.length + size;
  }
  const list = Buffer.concat(files.map((f) => f.entry)), end = Buffer.alloc(22);
  end.write('PK\x05\x06'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  async function* bytes() {
    for (const {file, head} of files) { yield head; yield* fs.createReadStream(file, {highWaterMark: 1 << 20}); }
    yield list; yield end;
  }
  const body = Readable.from(bytes());
  body.once('close', done);
  return {size: at + list.length + end.length, body: Readable.toWeb(body) as unknown as globalThis.ReadableStream};
}

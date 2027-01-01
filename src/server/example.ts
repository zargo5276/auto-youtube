import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {EXAMPLE_ID, MADE, SAMPLE} from '../example/where.ts';
import {DATA, inAccount, ROOT, type Account} from './account.ts';
import {copyFrom, print, projectDir, readProject} from './files.ts';
import {holdCopy} from './limits.ts';

/**
 * 모두가 보는 예시 영상 "우주로 간 샌드위치" (docs/36 조각 6). 로그인하지 않아도 읽을 수 있고 아무도 고칠 수 없다.
 * 서버를 켤 때 한 번 폴더로 펼쳐 두고, 그 뒤로는 읽기만 한다. 보는 사람이 생겨도 자료 폴더의 파일은 하나도 바뀌지 않는다.
 */
export {EXAMPLE_ID};
const HOME = path.join(DATA, 'examples'), FILM = path.join(ROOT, 'src/web/sample/sandwich.mp4');
const filesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort() : []);
/** 재료가 바뀌면 폴더의 이름이 달라져 새로 펼친다. 한 프로그램이 켜져 있는 동안은 바뀌지 않는다 */
const from = [...filesIn(SAMPLE), ...filesIn(MADE), FILM], version = print(from.map((f) => [path.relative(ROOT, f).replaceAll('\\', '/'), fs.statSync(f, {throwIfNoEntry: false})?.size ?? null]));
/** 예시의 주인. 아무도 이 사람으로 로그인할 수 없다 */
export const EXAMPLE: Account = {id: 'example', dir: path.join(HOME, version)};
const DIR = path.join(EXAMPLE.dir, 'projects', EXAMPLE_ID);
export const hasExample = () => fs.existsSync(DIR);

/** 서버를 켤 때 한 번. 다 펼친 뒤 이름을 바꿔, 도중에 꺼져도 반쪽이 보이지 않는다 */
export function openExample() {
  if (!fs.existsSync(MADE) || !fs.existsSync(FILM)) return;
  for (const old of fs.existsSync(HOME) ? fs.readdirSync(HOME) : []) if (old !== version) fs.rmSync(path.join(HOME, old), {recursive: true, force: true});
  if (hasExample()) return;
  const part = `${EXAMPLE.dir}.part`, dir = path.join(part, 'projects', EXAMPLE_ID), to = (name: string) => path.join(dir, name);
  fs.rmSync(part, {recursive: true, force: true});
  fs.cpSync(SAMPLE, dir, {recursive: true});
  for (const name of ['voice', 'render']) fs.mkdirSync(to(name));
  for (const f of fs.readdirSync(MADE)) {
    const file = path.join(MADE, f);
    if (f.endsWith('.wav.gz')) fs.writeFileSync(to(`voice/${f.slice(0, -3)}`), gunzipSync(fs.readFileSync(file)));
    else fs.cpSync(file, to(f.startsWith('film.') ? `render/${f}` : f), {recursive: true});
  }
  fs.copyFileSync(FILM, to('render/film.mp4'));
  fs.rmSync(EXAMPLE.dir, {recursive: true, force: true});
  fs.renameSync(part, EXAMPLE.dir);
}

/** 읽기만 하는 주소. 이 밖의 것은 GET이어도 열지 않는다. 저장 폴더에 모으는 것처럼 파일을 쓰는 GET이 있다 */
const OPEN = new RegExp(`^/api/(?:projects/${EXAMPLE_ID}(?:/(?:waves|loudness|maps/[\\w-]+))?|media/${EXAMPLE_ID}/(?:film/(?:mp4|srt|credits)|(?:asset|thumb|voice|image|sound)/[\\w.-]+))$`);
export const isExample = (at: string) => new RegExp(`^/api/(?:projects|media)/${EXAMPLE_ID}(?:/|$)`).test(at);
export const canRead = (method: string, at: string) => ['GET', 'HEAD'].includes(method) && OPEN.test(at);

/** 지금 사람의 영상으로 베낀다. 복사본은 다른 영상과 똑같이 고치고 지울 수 있다 */
export async function copyExample() {
  const [dir, project] = inAccount(EXAMPLE, () => [projectDir(EXAMPLE_ID), readProject(EXAMPLE_ID)] as const);
  const done = await holdCopy(dir);
  try { return await copyFrom(dir, project, project.title); } finally { done(); }
}

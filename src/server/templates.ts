import {randomInt} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {averageSeconds} from '../style.ts';
import {BASIC, LIMITS, lookFromOld} from '../look.ts';
import {OldTemplate, Template, VERSION, type Project} from '../schema.ts';
import {account} from './account.ts';
import {AppError, copyImages, createProject, imageFile, projectDir, readEdit, readPart, readProject, readSaved, readSettings, rename, saveEdit, TEMP, writeJson, writeSettings} from './files.ts';

/** 영상 템플릿: 처음부터 있는 다섯과 이용자가 저장한 것. 영상은 고른 때의 값을 베껴 가므로 여기서 무엇을 해도 만든 영상은 바뀌지 않는다 */

const homeOf = () => path.join(account().dir, 'templates'), oldFile = () => path.join(account().dir, 'template.json'), MINE = 'mine';
const fileOf = (id: string) => path.join(homeOf(), id, 'template.json');
type Broken = {id: string; name: string; message: string};
/** 읽을 수 없는 템플릿 하나가 목록과 새 영상을 막지 않게 따로 모은다. 파일은 그대로 둔다 */
function tried<T>(id: string, name: string, broken: Broken[], read: () => T | null): T | null {
  try { return read(); } catch (e) { if (!(e instanceof AppError)) throw e; broken.push({id, name, message: e.message}); return null; }
}
/** 1.0의 하나뿐이던 템플릿. 목록을 처음 고칠 때 옮기고, 원본은 남긴다 */
const old = (broken: Broken[] = []): Template | null => {
  const saved = fs.existsSync(homeOf()) ? null : tried(MINE, '내 템플릿', broken, () => readSaved(oldFile(), OldTemplate));
  return saved && {v: VERSION, id: MINE, name: '내 템플릿', look: lookFromOld(saved), pace_seconds: 3.2};
};
/** 이미지가 있는 폴더 */
export const imagesIn = (id: string) => (id === MINE && !fs.existsSync(homeOf()) ? path.join(account().dir, 'logo') : path.join(homeOf(), id));
function open() {
  const first = old();
  if (!first) return void fs.mkdirSync(homeOf(), {recursive: true});
  // 옮기다 꺼지면 templates가 없어 처음부터 다시 한다. 반쯤 옮긴 목록이 원본을 가리지 않는다
  const made = path.join(TEMP, 'templates'), dir = path.join(made, MINE);
  fs.rmSync(made, {recursive: true, force: true});
  writeJson(path.join(dir, 'template.json'), {...first, look: copyImages(first.look, imagesIn(MINE), dir), made: new Date().toISOString()} satisfies Template);
  rename(made, homeOf());
}

/** 만든 때를 적기 전의 템플릿은 폴더를 만든 때로 본다 */
const madeOf = (t: Template) => t.made ?? fs.statSync(path.join(homeOf(), t.id)).birthtime.toISOString();
function saved(): {mine: Template[]; broken: Broken[]} {
  const broken: Broken[] = [], first = old(broken);
  if (first || !fs.existsSync(homeOf())) return {mine: first ? [first] : [], broken};
  const mine = fs.readdirSync(homeOf()).flatMap((id) => { const t = tried(id, nameIn(id), broken, () => readSaved(fileOf(id), Template)); return t ? [{...t, id, made: madeOf({...t, id})}] : []; });
  return {mine: mine.sort((a, b) => a.made.localeCompare(b.made)), broken};
}
/** 읽을 수 없는 파일에서 이름만 꺼내 본다 */
function nameIn(id: string): string {
  try { const {name} = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')) as {name?: unknown}; if (typeof name === 'string' && name.trim()) return name.trim().slice(0, LIMITS.name); } catch { /* 글이 깨졌다 */ }
  return id;
}
export function templates() {
  const {mine, broken} = saved(), all = [...BASIC.map((t) => ({...t, basic: true})), ...mine.map((t) => ({...t, basic: false, say: ''}))], {template} = readSettings();
  return {templates: all, broken, used: (all.find((t) => t.id === template) ?? all.find((t) => t.id === MINE) ?? all[0]!).id};
}
function find(id: string): Template {
  const t = templates().templates.find((x) => x.id === id);
  if (!t) throw new AppError('not_found', '없는 템플릿입니다', '화면을 새로 고쳐 주세요.');
  return t;
}
function mine(id: string) {
  open();
  const t = readSaved(fileOf(find(id).id), Template);
  if (!t) throw new AppError('bad_input', '처음부터 있는 템플릿은 바꿀 수 없습니다', '이 영상의 모양을 새 템플릿으로 저장해 주세요.');
  return t;
}

/** 새 영상은 기본 템플릿으로 시작한다 */
export function newProject(topic: string, format: Project['format']) {
  const t = find(templates().used);
  return createProject(topic, format, t, imagesIn(t.id));
}
/** 영상의 모양을 이 템플릿으로 바꾼다. 장면마다 따로 정한 것은 남는다. 장면을 나누기 전이면 장면 길이도 따른다 */
export function applyTemplate(project: string, id: string) {
  const t = find(id), look = copyImages(t.look, imagesIn(t.id), projectDir(project));
  saveEdit(project, {template: {id: t.id, name: t.name}, base: look, look, ...(!readPart(project, 'scenes').scenes.length && {pace_seconds: t.pace_seconds})});
}
/** 이 영상의 모양을 템플릿으로 저장한다. into가 있으면 그 템플릿을 고친다 */
export function saveTemplate(project: string, {name, into}: {name?: string; into?: string}): Template {
  open();
  const old = into === undefined ? null : mine(into), id = old?.id ?? newId(), {edit} = readEdit(project), look = copyImages(edit.look, projectDir(project), path.join(homeOf(), id));
  const next = Template.parse({v: VERSION, id, name: old?.name ?? name, look, pace_seconds: averageSeconds(readProject(project)), ...(old?.from && {from: old.from}), made: old ? madeOf(old) : new Date().toISOString()});
  writeJson(fileOf(id), next);
  saveEdit(project, {template: {id, name: next.name}, base: edit.look});
  return next;
}
/** 말이나 영상에서 만든 모양을 새 템플릿으로 저장한다. 이미지는 영상의 편집 단계에서만 넣는다 */
export function addTemplate({name, look, pace_seconds, from}: Pick<Template, 'name' | 'look' | 'pace_seconds' | 'from'>): Template {
  if (look.logo.kind === 'image' || look.caption.back.kind === 'image' || look.logo.file || look.caption.back.file) throw new AppError('bad_input', '이미지가 든 모양은 여기서 저장할 수 없습니다', '저장한 뒤 영상의 편집 단계에서 이미지를 넣어 주세요.');
  open();
  const id = newId(), next = Template.parse({v: VERSION, id, name, look, pace_seconds, ...(from && {from}), made: new Date().toISOString()});
  writeJson(fileOf(id), next);
  return next;
}
const newId = () => { for (;;) { const id = `t${Array.from({length: 7}, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('')}`; if (!fs.existsSync(path.join(homeOf(), id))) return id; } };
export const renameTemplate = (id: string, name: string) => { const t = mine(id); writeJson(fileOf(id), Template.parse({...t, name, made: madeOf(t)})); };
export function removeTemplate(id: string) {
  mine(id);
  fs.rmSync(path.join(homeOf(), id), {recursive: true, force: true});
  const settings = readSettings();
  if (settings.template === id) writeSettings({...settings, template: null});
}
export const useTemplate = (id: string) => writeSettings({...readSettings(), template: find(id).id});
export const templateImage = (id: string, name: string) => imageFile(name, imagesIn(find(id).id));

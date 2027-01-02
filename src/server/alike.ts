import {alikeOf, type Alike, type Told} from '../alike.ts';
import type {Project} from '../schema.ts';
import {listProjects, readEdit, readPart, readProject} from './files.ts';

/** 내 영상 가운데 구성이 있는 것과 견준다. 계정의 폴더만 읽으므로 남의 영상은 보지 않는다 */
function told(p: Project): Told {
  const {sections, lines} = readPart(p.id, 'script');
  return {id: p.id, title: p.title, sections: sections.map(({name, content}) => ({name, content})), opening: lines[0]?.text ?? p.brief?.question.value ?? '', template: readEdit(p.id).edit.template};
}
/** 읽지 못하는 영상 하나 때문에 구성 화면이 막히지 않게 건너뛴다 */
const quietly = <T>(read: () => T): T | null => { try { return read(); } catch { return null; } };

export function alikeTo(id: string): Alike | null {
  const project = readProject(id), me = told(project), print = (t: Told) => JSON.stringify(t.sections), mine = print(me), others: Told[] = [];
  // 이 롱폼에서 만든 쇼츠와 이 영상의 사본은 같은 이야기라 견주지 않는다
  const rest = listProjects().flatMap((x) => (x === id ? [] : quietly(() => readProject(x)) ?? [])).filter((p) => !p.origin && p.id !== project.origin?.project).toSorted((a, b) => b.created.localeCompare(a.created));
  const seen = new Set([mine]);
  for (const p of rest) {
    const other = quietly(() => told(p));
    if (!other || other.sections.length < 2 || seen.has(print(other))) continue;
    seen.add(print(other));
    others.push(other);
    if (others.length === 5) break;
  }
  return alikeOf(me, others);
}

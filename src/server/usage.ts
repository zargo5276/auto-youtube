import fs from 'node:fs';
import path from 'node:path';
import {UsageLine, VERSION} from '../schema.ts';
import {DATA, listTrash} from './files.ts';

/** 사용량 기록. 한 번에 한 줄을 더하고 고치지 않는다. 영상을 지워도 남는다 */
const FILE = path.join(DATA, 'usage.jsonl');

export function record(line: Omit<UsageLine, 'v' | 'at'>) {
  fs.mkdirSync(DATA, {recursive: true});
  // 쓰다 꺼져 줄이 끊겼으면 다음 줄까지 버리지 않게 줄을 바꾸고 쓴다
  const old = fs.existsSync(FILE) ? fs.readFileSync(FILE) : Buffer.alloc(0), cut = old.length > 0 && old.at(-1) !== 10;
  fs.appendFileSync(FILE, `${cut ? '\n' : ''}${JSON.stringify({v: VERSION, at: new Date().toISOString(), ...line})}\n`, {flush: true});
}

function readAll(): UsageLine[] {
  if (!fs.existsSync(FILE)) return [];
  return fs.readFileSync(FILE, 'utf8').split('\n').flatMap((text) => {
    try { return [UsageLine.parse(JSON.parse(text))]; } catch { return []; }
  });
}

export const monthOf = (at: string | Date) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const ROLES = ['기획', '대본', '자료', '검토'] as const;

function claudeTotal(lines: UsageLine[]) {
  const total = {calls: 0, uncounted: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, tokens: 0, web_searches: 0, est_usd: 0};
  for (const line of lines) {
    if (line.tool !== 'claude') continue;
    total.calls += line.count;
    if (!line.ok) total.uncounted += line.count;
    total.web_searches += line.web_searches ?? 0;
    total.est_usd += line.est_usd ?? 0;
    for (const m of Object.values(line.models ?? {})) for (const k of ['input', 'output', 'cache_read', 'cache_write'] as const) {
      total[k] += m[k];
      total.tokens += m[k];
    }
  }
  return total;
}
const countOf = (lines: UsageLine[], ...tools: UsageLine['tool'][]) => lines.filter((l) => l.ok && tools.includes(l.tool)).reduce((n, l) => n + l.count, 0);

const sum = (lines: UsageLine[]) => ({
  claude: claudeTotal(lines), searches: countOf(lines, 'commons', 'nasa', 'pixabay'), voices: countOf(lines, 'voice'), films: countOf(lines, 'film'),
});

/** 영상 하나가 지금까지 쓴 양 */
export const usageOfProject = (id: string) => sum(readAll().filter((l) => l.project === id));

export function usageOf(month: string, titles: Map<string, string>) {
  const all = readAll(), lines = all.filter((l) => monthOf(l.at) === month);
  const trash = new Map(listTrash().map((t) => [t.id, t.title]));
  return {
    month,
    /** 기록이 있는 첫 달. 그보다 앞으로는 넘기지 않는다 */
    first: all.length ? all.map((l) => monthOf(l.at)).sort()[0]! : null,
    ...sum(lines),
    roles: ROLES.map((role) => ({role, ...claudeTotal(lines.filter((l) => l.role === role))})),
    videos: [...Map.groupBy(lines, (l) => l.project)].map(([id, some]) => ({
      id, title: id === null ? '영상을 만들기 전' : titles.get(id) ?? trash.get(id) ?? '지운 영상', ...sum(some),
    })),
  };
}

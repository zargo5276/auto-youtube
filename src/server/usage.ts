import fs from 'node:fs';
import path from 'node:path';
import {MAKERS, SPEAKERS} from '../models.ts';
import {UsageLine, VERSION} from '../schema.ts';
import {account} from './account.ts';
import {listTrash} from './files.ts';

/** 사용량 기록. 한 번에 한 줄을 더하고 고치지 않는다. 영상을 지워도 남는다 */
const fileOf = () => path.join(account().dir, 'usage.jsonl');

export function record(line: Omit<UsageLine, 'v' | 'at'>) {
  const file = fileOf();
  fs.mkdirSync(path.dirname(file), {recursive: true});
  // 쓰다 꺼져 줄이 끊겼으면 다음 줄까지 버리지 않게 줄을 바꾸고 쓴다
  const old = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0), cut = old.length > 0 && old.at(-1) !== 10;
  fs.appendFileSync(file, `${cut ? '\n' : ''}${JSON.stringify({v: VERSION, at: new Date().toISOString(), ...line})}\n`, {flush: true});
}

/** 같은 작업(ref)을 다시 적은 줄은 마지막 것만 센다. 때와 차례는 처음 시킨 때다. 요금이 나가지 않은 것으로 끝나면 0회라 뺀다 */
function readAll(): UsageLine[] {
  const file = fileOf();
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split('\n').flatMap((text) => {
    try { return [UsageLine.parse(JSON.parse(text))]; } catch { return []; }
  });
  const all = new Map<unknown, UsageLine>();
  for (const l of lines) { const key = l.ref === undefined ? l : `${l.project} ${l.ref}`, first = all.get(key); all.set(key, first ? {...l, at: first.at} : l); }
  return [...all.values()].filter((l) => l.ref === undefined || l.count > 0);
}

/** 완성한 영상. 영상을 지워도 남는다 */
export const filmsMade = () => readAll().flatMap((l) => (l.tool === 'film' && l.ok ? [{project: l.project, at: l.at}] : []));

/** 오늘 이 도구로 한 횟수. 하루는 서버의 시각으로 자정부터다 */
export const countToday = (tool: UsageLine['tool']) => { const from = new Date().setHours(0, 0, 0, 0); return readAll().filter((l) => l.tool === tool && Date.parse(l.at) >= from).reduce((n, l) => n + l.count, 0); };

export const monthOf = (at: string | Date) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const ROLES = ['기획', '대본', '자료', '검토'] as const;

function total(lines: UsageLine[], tool: UsageLine['tool']) {
  const sum = {calls: 0, uncounted: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, tokens: 0, web_searches: 0, est_usd: 0};
  for (const line of lines) {
    if (line.tool !== tool) continue;
    sum.calls += line.count;
    if (!line.ok) sum.uncounted += line.count;
    sum.web_searches += line.web_searches ?? 0;
    sum.est_usd += line.est_usd ?? 0;
    for (const m of Object.values(line.models ?? {})) for (const k of ['input', 'output', 'cache_read', 'cache_write'] as const) {
      sum[k] += m[k];
      sum.tokens += m[k];
    }
  }
  return sum;
}
const claudeTotal = (lines: UsageLine[]) => total(lines, 'claude');
/** 구독이 아닌 AI. usd는 받은 토큰으로 센 어림 금액이고, unknown은 금액을 모르는 호출의 수다. 값을 모르는 모델과, 유료 AI가 중간에 끊긴 것이다. 무료는 끊겨도 0원으로 적혀 있다 */
const othersOf = (lines: UsageLine[]) => MAKERS.filter((m) => m !== 'claude').flatMap((maker) => {
  const {est_usd: usd, web_searches: _, ...rest} = total(lines, maker);
  return rest.calls ? [{maker, ...rest, usd, unknown: maker === 'gemini' ? 0 : lines.filter((l) => l.tool === maker && l.est_usd === undefined).reduce((n, l) => n + l.count, 0)}] : [];
});
const countOf = (lines: UsageLine[], ...tools: UsageLine['tool'][]) => lines.filter((l) => l.ok && tools.includes(l.tool)).reduce((n, l) => n + l.count, 0);

/** 내 목소리로 읽은 회사. 끊겨서 금액을 모르는 것은 unknown이다 */
const speakersOf = (lines: UsageLine[]) => SPEAKERS.flatMap((maker) => {
  const own = lines.filter((l) => l.tool === maker);
  return own.length ? [{maker, calls: own.reduce((n, l) => n + l.count, 0), chars: own.reduce((n, l) => n + (l.ok ? l.chars ?? 0 : 0), 0), usd: own.reduce((n, l) => n + (l.est_usd ?? 0), 0), unknown: own.filter((l) => l.est_usd === undefined).reduce((n, l) => n + l.count, 0)}] : [];
});

const sum = (lines: UsageLine[]) => ({
  claude: claudeTotal(lines), others: othersOf(lines), speakers: speakersOf(lines), /** 실제로 나가는 돈의 어림. 구독은 넣지 않는다 */ usd: [...othersOf(lines), ...speakersOf(lines)].reduce((n, x) => n + x.usd, 0), unknown: [...othersOf(lines), ...speakersOf(lines)].reduce((n, x) => n + x.unknown, 0),
  web: countOf(lines, 'tavily'), searches: countOf(lines, 'commons', 'nasa', 'pixabay'), voices: countOf(lines, 'voice'), films: countOf(lines, 'film'),
});

/** 영상 하나가 지금까지 쓴 양 */
export const usageOfProject = (id: string) => sum(readAll().filter((l) => l.project === id));

/** 영상마다 쓴 돈. 목록에서 한 번에 센다 */
export const spentAll = () => new Map([...Map.groupBy(readAll(), (l) => l.project)].map(([id, lines]) => { const {usd, unknown} = sum(lines); return [id, {usd, unknown}]; }));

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

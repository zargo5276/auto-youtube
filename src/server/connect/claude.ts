import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {TASKS, type Task} from '../../ai/forms.ts';
import {AppError, ROOT} from '../files.ts';
import {record} from '../usage.ts';

/** Claude 구독으로 `claude`를 부른다. 부르는 법의 근거는 docs/08 2장 */

const MODEL = 'claude-opus-5-6', EFFORT = 'medium', AT_ONCE = 2;

/**
 * 물려줄 환경 변수는 이것뿐이다. ANTHROPIC_API_KEY나 클라우드 설정이 섞이면 구독 대신 API로 청구된다.
 * 이름을 더할 때는 docs/08을 먼저 고친다.
 */
const PASSED = ['PATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TEMP'];
const cleanEnv = () => Object.fromEntries(PASSED.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));

const Tokens = z.object({inputTokens: z.number(), outputTokens: z.number(), cacheReadInputTokens: z.number(), cacheCreationInputTokens: z.number(), webSearchRequests: z.number()});
const Result = z.object({
  type: z.literal('result'), is_error: z.boolean(), result: z.string().optional(), structured_output: z.unknown().optional(), api_error_status: z.number().nullish(),
  total_cost_usd: z.number().optional(), modelUsage: z.record(z.string(), Tokens).optional(),
});
const RateLimit = z.object({type: z.literal('rate_limit_event'), rate_limit_info: z.object({status: z.string(), resetsAt: z.number().optional()})});
const Report = z.object({usage_report: z.object({rate_limits: z.object({
  limits: z.array(z.object({kind: z.string(), percent: z.number(), resets_at: z.string().nullable(), scope: z.object({model: z.object({display_name: z.string()}).nullish()}).nullish()})).nullable(),
  extra_usage: z.object({is_enabled: z.boolean()}).nullish(),
}).nullable()})});

/** 검사할 때는 CLAUDE_BIN에 가짜 프로그램(.ts)을 넣는다 */
function run(args: string[], {input = '', seconds, signal}: {input?: string; seconds: number; signal?: AbortSignal}) {
  const bin = process.env.CLAUDE_BIN ?? 'claude', fake = bin.endsWith('.ts');
  // 저장소의 CLAUDE.md와 설정이 섞이지 않게 빈 폴더에서 켠다
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  return new Promise<{messages: unknown[]; text: string}>((done, fail) => {
    const child = spawn(fake ? process.execPath : bin, fake ? [bin, ...args] : args, {cwd, env: cleanEnv(), windowsHide: true, signal, timeout: seconds * 1000});
    const out: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.resume();
    child.stdin.on('error', () => {}); // 다 읽기 전에 끝난 경우. 까닭은 결과에서 본다
    child.stdin.end(input);
    child.once('error', fail);
    child.once('close', () => {
      const text = Buffer.concat(out).toString('utf8');
      const messages = text.split('\n').flatMap((line) => { try { return [JSON.parse(line) as unknown]; } catch { return []; } });
      done({messages, text});
    });
  }).finally(() => fs.rmSync(cwd, {recursive: true, force: true, maxRetries: 5}));
}
const find = <T extends z.ZodType>(messages: unknown[], shape: T) => messages.map((m) => shape.safeParse(m)).findLast((p) => p.success)?.data;

/* ───────── 로그인과 구독 비율 ───────── */

export type Login = 'ok' | 'missing' | 'signed_out' | 'not_plan';
/** 구독으로 로그인했는지 본다. 모델을 부르지 않는다 */
async function login(): Promise<Login> {
  let text: string;
  try {
    ({text} = await run(['auth', 'status'], {seconds: 30}));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
  const parsed = z.object({authMethod: z.string()}).safeParse((() => { try { return JSON.parse(text); } catch { return null; } })());
  if (!parsed.success || parsed.data.authMethod === 'none') return 'signed_out';
  return parsed.data.authMethod === 'claude.ai' ? 'ok' : 'not_plan';
}

/** limits가 null이면 "확인할 수 없음"이다. 0%로 보이지 않게 한다 */
export type Plan = {at: string; login: Login; limits: {kind: string; model: string | null; percent: number; resets_at: string | null}[] | null; extra: boolean | null};
let plan: Plan | null = null, reading: Promise<Plan> | null = null;
export const lastPlan = () => plan;

/** 계정 전체의 구독 비율. 저장하지 않고 읽은 시각과 함께 기억한다 */
export const refreshPlan = () => (reading ??= readPlan().then((p) => (plan = p)).finally(() => (reading = null)));
async function readPlan(): Promise<Plan> {
  const at = new Date().toISOString(), unknown = {at, limits: null, extra: null};
  const state = await login();
  if (state !== 'ok') return {...unknown, login: state};
  try {
    const {messages} = await run(['-p', '/usage', '--safe-mode', '--no-session-persistence', '--output-format', 'stream-json', '--verbose'], {seconds: 60});
    const limits = find(messages, Report)?.usage_report.rate_limits;
    if (!limits?.limits?.length) return {...unknown, login: 'ok'};
    return {
      at, login: 'ok', extra: limits.extra_usage?.is_enabled ?? null,
      limits: limits.limits.map((l) => ({kind: l.kind, model: l.scope?.model?.display_name ?? null, percent: l.percent, resets_at: l.resets_at})),
    };
  } catch (e) {
    console.error(e);
    return {...unknown, login: 'ok'};
  }
}

/** 같은 페이지인지 견줄 주소. 뒤의 표시(#)와 빗금은 뺀다 */
export const addressOf = (url: string) => { try { const u = new URL(url); return `${u.host.replace(/^www\./, '')}${decodeURI(u.pathname).replace(/\/$/, '')}${u.search}`; } catch { return url; } };

/* ───────── 일 시키기 ───────── */

const LOGIN_ERROR: Record<Exclude<Login, 'ok'>, [string, string]> = {
  missing: ['이 PC에 Claude Code가 없습니다', 'Claude Code를 설치하고 로그인한 뒤 다시 시도해 주세요.'],
  signed_out: ['Claude에 로그인되어 있지 않습니다', '명령 창에서 claude를 실행해 로그인한 뒤 다시 시도해 주세요.'],
  not_plan: ['Claude가 구독이 아닌 방식으로 연결되어 있습니다', '요금이 따로 나갈 수 있어 멈췄습니다. 명령 창에서 claude를 실행해 구독 계정으로 로그인해 주세요.'],
};
/** 켜 둔 사이에 로그인이 바뀔 수 있어 부르기 전마다 본다. 0.4초 걸리고 모델은 부르지 않는다 */
async function assertPlan() {
  const state = await login();
  if (state !== 'ok') throw new AppError('not_ready', ...LOGIN_ERROR[state]);
}

let running = 0;
const queue: (() => void)[] = [];
/** 한 번에 둘까지만 부른다 */
async function inTurn<T>(work: () => Promise<T>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (running >= AT_ONCE) await new Promise<void>((go, stop) => {
    const start = () => { signal?.removeEventListener('abort', leave); go(); }, leave = () => { queue.splice(queue.indexOf(start), 1); stop(signal!.reason as Error); };
    queue.push(start);
    signal?.addEventListener('abort', leave, {once: true});
  });
  else running++;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

/** 보낼 글과 그림. 그림마다 앞에 이름을 적은 글을 둔다 */
export type Content = ({type: 'text'; text: string} | {type: 'image'; source: {type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string}})[];

type Answer<T extends Task> = z.infer<(typeof TASKS)[T]['form']>;

/** 담당 AI에게 일을 하나 시키고 양식에 맞는 답을 받는다. 실패하면 한 번만 다시 부른다 */
export async function ask<T extends Task>(task: T, input: string | Content, {project, signal, seen}: {project: string | null; signal?: AbortSignal; /** 웹 검색 결과에 나온 주소를 여기에 담는다 */ seen?: Set<string>}): Promise<Answer<T>> {
  return inTurn(async () => {
    signal?.throwIfAborted();
    for (let left = 1; ; left--) {
      await assertPlan();
      const answer = await once(task, input, project, signal, seen);
      if (answer !== undefined) return answer;
      if (left === 0) throw new AppError('broken', 'Claude에게서 올바른 답을 받지 못했습니다', '잠시 뒤 다시 시도해 주세요.');
    }
  }, signal);
}

async function once<T extends Task>(task: T, input: string | Content, project: string | null, signal?: AbortSignal, seen?: Set<string>): Promise<Answer<T> | undefined> {
  const {form, role, tools, seconds} = TASKS[task], started = Date.now();
  const guide = (name: string) => path.join(ROOT, 'src/ai', `${name}.md`);
  const {$schema: _, ...schema} = z.toJSONSchema(form, {target: 'draft-07'});
  const args = [
    '-p', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--system-prompt-file', guide(task), '--append-system-prompt-file', guide('common'),
    '--model', MODEL, '--effort', EFFORT, '--json-schema', JSON.stringify(schema), '--tools', tools, ...(tools ? ['--allowedTools', tools] : []),
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  ];
  const content = typeof input === 'string' ? [{type: 'text', text: input}] : input;
  const messages = await run(args, {input: `${JSON.stringify({type: 'user', message: {role: 'user', content}})}\n`, seconds, signal}).then((r) => r.messages, (e: unknown) => {
    if (!signal?.aborted) console.error(e);
    return [];
  });
  // 도구가 돌려준 글(user)에 검색 결과의 주소가 있다
  if (seen) for (const m of messages) if ((m as {type?: string}).type === 'user') for (const [url] of JSON.stringify(m).matchAll(/https?:\/\/[^\s"'\\<>)\]]+/g)) seen.add(addressOf(url));
  const result = find(messages, Result), limit = find(messages, RateLimit)?.rate_limit_info;
  record({
    project, tool: 'claude', task, role, ok: result !== undefined, count: 1, took: (Date.now() - started) / 1000,
    ...(result?.modelUsage && {
      models: Object.fromEntries(Object.entries(result.modelUsage).map(([name, m]) => [name, {input: m.inputTokens, output: m.outputTokens, cache_read: m.cacheReadInputTokens, cache_write: m.cacheCreationInputTokens}])),
      web_searches: Object.values(result.modelUsage).reduce((n, m) => n + m.webSearchRequests, 0),
    }),
    ...(result?.total_cost_usd !== undefined && {est_usd: result.total_cost_usd}),
  });
  signal?.throwIfAborted();
  if (!result) return undefined;
  // 사용량이 다 차도 종료 코드와 subtype은 성공으로 온다. is_error로만 판단한다
  if (result.is_error && (result.api_error_status === 429 || limit?.status === 'rejected')) {
    throw new AppError('claude_limit', 'Claude 사용량이 모두 찼습니다', '초기화된 뒤 이어서 할 수 있습니다. 지금까지 작업은 저장되었습니다.', limit?.resetsAt ? new Date(limit.resetsAt * 1000).toISOString() : null);
  }
  if (result.is_error) return undefined;
  const answer = form.safeParse(result.structured_output);
  return answer.success ? (answer.data as Answer<T>) : undefined;
}

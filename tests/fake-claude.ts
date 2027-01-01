import fs from 'node:fs';
import path from 'node:path';
import {answerFor} from './fake-answers.ts';

/**
 * 가짜 claude. 진짜를 부르지 않고 정해 둔 답을 낸다. auto가 참이면 일마다 지어낸 답을 내고, tasks에 적은 답은 차례로 먼저 쓴다.
 * TEMP의 fake.json에서 할 답을 읽고, 받은 것(인자, 환경 변수 이름, 글)을 calls.jsonl에 남긴다.
 */
const temp = process.env.TEMP!, args = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(path.join(temp, 'fake.json'), 'utf8')) as {auth?: unknown; usage?: unknown; answers?: (unknown[] | 'hang' | 'cut')[]; auto?: boolean; delay?: number; links?: string[]; tasks?: Record<string, unknown[]>};
const say = (...messages: unknown[]) => { for (const m of messages) console.log(JSON.stringify(m)); };

const input = args[0] === 'auth' ? '' : fs.readFileSync(0, 'utf8');
const calls = path.join(temp, 'calls.jsonl');
const before = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l.includes('--json-schema')).length : 0;
fs.appendFileSync(calls, `${JSON.stringify({
  args, env: Object.keys(process.env), cwd: fs.readdirSync('.'), input,
})}\n`);

if (args[0] === 'auth') console.log(JSON.stringify(plan.auth ?? {loggedIn: true, authMethod: 'claude.ai'}, null, 2));
else if (args.includes('/usage')) say({type: 'system', subtype: 'init'}, {type: 'assistant', message: {content: []}, ...(plan.usage ? {usage_report: plan.usage} : {})}, {type: 'result', subtype: 'success', is_error: false, result: ''});
else if (plan.auto) {
  const task = path.basename(args[args.indexOf('--system-prompt-file') + 1]!, '.md'), text = JSON.parse(input).message.content.map((c: {text?: string}) => c.text ?? '').join('\n');
  const nth = fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l.includes(`${task}.md`)).length - 1, given = plan.tasks?.[task]?.[nth];
  if (plan.delay) await new Promise((done) => setTimeout(done, plan.delay));
  if (['search', 'fact-check'].includes(task) && plan.links) say({type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: 't1', content: `Web search results for query: "a"\n\nLinks: ${JSON.stringify(plan.links.map((url) => ({title: 'a', url})))}`}]}});
  if (given === 'limit') say({type: 'rate_limit_event', rate_limit_info: {status: 'rejected', resetsAt: Math.round(Date.now() / 1000) + 3600}}, {type: 'result', is_error: true, api_error_status: 429, result: 'limit'});
  else say({type: 'result', subtype: 'success', is_error: false, structured_output: given ?? answerFor(task, text), total_cost_usd: 0.01, modelUsage: {'claude-opus-5-6': {inputTokens: 1000, outputTokens: 300, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0}}});
} else {
  const answer = plan.answers?.[before] ?? 'cut';
  if (answer === 'hang') setTimeout(() => {}, 60_000);
  else if (answer === 'cut') process.exitCode = 1;
  else say(...answer);
}

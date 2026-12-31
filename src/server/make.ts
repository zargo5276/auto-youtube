import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {z} from 'zod';
import {assetOf, FPS, type Asset} from '../video/input.ts';
import {channelOf} from '../video/template.ts';
import {buildTimeline, timesOf} from '../video/timeline.ts';
import {checkFile, checkLayout, checkPlan, type Problem} from './check.ts';
import {DATA, loadProject, writeJson} from './files.ts';
import {shapeOf} from './map.ts';
import {renderFilm} from './render.ts';
import {mixNarration, speak} from './voice.ts';

/** 예비 방식. 음성 → 편집표 → 합성 전 검사 → 합성 → 완성 검사. 돈이 드는 요청은 없다 */
const {values, positionals} = parseArgs({allowPositionals: true, options: {voice: {type: 'string'}, portrait: {type: 'boolean', default: false}, layout: {type: 'string'}}});
if (positionals.length !== 1) {
  console.error('쓰는 법: npm run make -- <영상 폴더> [--voice 0~9] [--portrait] [--layout full|paper|side]');
  process.exit(2);
}
const started = Date.now(), log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(3)}초] ${s}`);

function stopIf(problems: Problem[], when: string) {
  if (!problems.length) return log(`${when}: 걸린 것 없음`);
  log(`${when}: ${problems.length}개 걸림`);
  for (const p of problems) console.log(`  - ${p.check} | ${p.where} | ${p.message}`);
  process.exit(1);
}

const loaded = loadProject(positionals[0]!), {dir, project, script, scenes, media, research} = loaded;
const voice = z.coerce.number().int().min(0).max(9).parse(values.voice ?? project.voice.speaker);
const template = {...loaded.template, layout: z.enum(['full', 'paper', 'side']).parse(values.layout ?? loaded.template.layout)};
const orientation = values.portrait || project.format === 'short' ? 'portrait' : 'landscape', channel = channelOf(template, orientation);
const outDir = path.join(DATA, 'projects', path.basename(dir)), voiceDir = path.join(outDir, 'voice', String(voice));
const name = `final-voice${voice}-${orientation}${values.layout ? `-${values.layout}` : ''}`, out = path.join(outDir, `${name}.mp4`);

const {lines, total} = timesOf(speak(script.lines, voice, voiceDir).map((l, i) => ({...l, gap: script.lines[i]!.gap ?? project.voice.gap})));
const timeline = buildTimeline(lines, total, scenes.scenes);
log(`음성 ${lines.length}문장, 장면 ${timeline.scenes.length}개, ${(timeline.frames / FPS).toFixed(1)}초`);
stopIf(checkPlan(loaded, timeline), '합성 전 검사');

const narration = await mixNarration(lines, timeline.frames / FPS, voiceDir);
const used = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])), mine = media.media.filter((m) => used.has(m.id));
const assets: Record<string, Asset> = {}, maps = Object.fromEntries(mine.flatMap((m) => { const shape = m.drawn && 'region_at' in m.drawn && shapeOf(m.drawn); return shape ? [[m.id, shape]] : []; }));
let shown = 0;
const {layout} = await renderFilm((link) => {
  for (const m of mine) { const asset = assetOf(m, research.materials, () => link(path.join(dir, 'assets', m.file!))); if (asset) assets[m.id] = asset; }
  return {channel, orientation, timeline, assets, maps, narration: [{src: link(narration), from: 0}], logo: template.logo.kind === 'image' && template.logo.file ? link(path.join(dir, template.logo.file)) : null};
}, out, (p) => {
  if (p >= shown + 0.25) log(`합성 ${Math.round((shown = Math.floor(p * 4) / 4) * 100)}%`);
});
log(`합성 끝: ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1e6).toFixed(1)}MB)`);

const {problems, measured} = await checkFile(out, orientation, timeline.frames);
const all = [...checkLayout(layout, timeline, assets, channel, orientation), ...problems];
writeJson(path.join(outDir, `${name}.check.json`), {problems: all, measured, scenes: timeline.scenes.map((s) => ({scene: s.id, media: s.pick, start: s.from / FPS, seconds: s.frames / FPS})), layout});
log(`잰 값: ${JSON.stringify(measured)}`);
stopIf(all, '완성 검사');

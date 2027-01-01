import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {z} from 'zod';
import {assetOf, FPS, type Asset} from '../video/input.ts';
import {resolve, turnsOf} from '../look.ts';
import {restsOf} from '../video/sound.ts';
import {channelOf} from '../video/template.ts';
import {buildTimeline, timesOf} from '../video/timeline.ts';
import {checkFile, checkLayout, checkPlan, type Problem} from './check.ts';
import {DATA, loadProject, writeJson} from './files.ts';
import {shapeOf} from './map.ts';
import {renderFilm} from './render.ts';
import {mixFilm, soundFile, voiceLoudness} from './mix.ts';
import {piecesWith} from './view.ts';
import {speak} from './voice.ts';

/** 예비 방식. 음성 → 편집표 → 합성 전 검사 → 합성 → 완성 검사. 돈이 드는 요청은 없다 */
const {values, positionals} = parseArgs({allowPositionals: true, options: {voice: {type: 'string'}, portrait: {type: 'boolean', default: false}}});
if (positionals.length !== 1) {
  console.error('쓰는 법: npm run make -- <영상 폴더> [--voice 0~9] [--portrait]');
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
const {look} = loaded.edit;
const orientation = values.portrait || project.format === 'short' ? 'portrait' : 'landscape', channel = channelOf(look, orientation);
const outDir = path.join(DATA, 'projects', path.basename(dir)), voiceDir = path.join(outDir, 'voice', String(voice));
const name = `final-voice${voice}-${orientation}`, out = path.join(outDir, `${name}.mp4`);

const {lines, total} = timesOf(speak(script.lines, voice, voiceDir).map((l, i) => ({...l, gap: script.lines[i]!.gap ?? project.voice.gap})));
const timeline = buildTimeline(lines, total, resolve(scenes.scenes, look, turnsOf(script.lines)));
log(`음성 ${lines.length}문장, 장면 ${timeline.scenes.length}개, ${(timeline.frames / FPS).toFixed(1)}초`);
stopIf(checkPlan(loaded, timeline), '합성 전 검사');

const {music, effects} = loaded.edit, pieces = music.length + effects.length ? piecesWith(loaded, {lines, timeline}, await voiceLoudness(lines.map((l) => ({file: l.file, key: ''})))) : [];
const {file: narration} = await mixFilm({lines, total: timeline.frames / FPS, folder: voiceDir, pieces, fileOf: (x) => soundFile(dir, loaded.sounds.sounds, x)});
const used = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])), mine = media.media.filter((m) => used.has(m.id));
const assets: Record<string, Asset> = {}, maps = Object.fromEntries(mine.flatMap((m) => { const shape = m.drawn && 'region_at' in m.drawn && shapeOf(m.drawn); return shape ? [[m.id, shape]] : []; }));
let shown = 0;
const {layout} = await renderFilm((link) => {
  for (const m of mine) { const asset = assetOf(m, research.materials, () => link(path.join(dir, 'assets', m.file!))); if (asset) assets[m.id] = asset; }
  return {channel, orientation, timeline, assets, maps, narration: [{src: link(narration), from: 0}], logo: look.logo.kind === 'image' && look.logo.file ? link(path.join(dir, look.logo.file)) : null, back: look.caption.back.kind === 'image' && look.caption.back.file ? link(path.join(dir, look.caption.back.file)) : null};
}, out, (p) => {
  if (p >= shown + 0.25) log(`합성 ${Math.round((shown = Math.floor(p * 4) / 4) * 100)}%`);
});
log(`합성 끝: ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1e6).toFixed(1)}MB)`);

const {problems, measured} = await checkFile(out, orientation, timeline.frames, restsOf(lines));
const all = [...checkLayout(layout, timeline, assets, channel, orientation), ...problems];
writeJson(path.join(outDir, `${name}.check.json`), {problems: all, measured, scenes: timeline.scenes.map((s) => ({scene: s.id, media: s.pick, start: s.from / FPS, seconds: s.frames / FPS})), layout});
log(`잰 값: ${JSON.stringify(measured)}`);
stopIf(all, '완성 검사');

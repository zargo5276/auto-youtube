import fs from 'node:fs';
import path from 'node:path';
import type {Media} from '../schema.ts';
import {FPS, isTold, SIZE, type Asset, type Orientation} from '../video/input.ts';
import {checkedFrame, type FrameLayout, type TextBox} from '../video/layout.ts';
import {SAFE, type Channel} from '../video/template.ts';
import {fitClip, runsOf, type Timeline} from '../video/timeline.ts';
import {COLORS, ff, measureLoudness, TARGET} from './ffmpeg.ts';
import {sha256, type Loaded} from './files.ts';
import {allowed, needOf} from './view.ts';

export type Problem = {check: string; where: string; message: string};

/** 글자의 자리에서 찾은 것을 적는 수. 이보다 많으면 어차피 템플릿을 고쳐야 한다 */
const MOST = 200;
/** 같은 것이 되풀이되어도 이만큼 살펴보면 그만둔다. 위조한 기록이 서버를 붙들지 못하게 한다 */
const TRIES = 20 * MOST;
const LONGEST_SILENCE = 1, LOUDNESS_GAP = 1, LENGTH_GAP = 0.1;
const pickOf = ({pick, insert}: Timeline['scenes'][number]) => [pick, ...(insert ? [insert.media] : [])];
const nameOf = (s: Timeline['scenes'][number]) => `장면 ${s.id}`;

/** 합성하기 전에 알 수 있는 것. 몇 분을 기다린 뒤에 알게 되지 않도록 먼저 본다 */
export function checkPlan({dir, script, research, media: {media}}: Pick<Loaded, 'dir' | 'script' | 'research' | 'media'>, timeline: Timeline): Problem[] {
  const out: Problem[] = [], seen = new Map<string, string>();
  for (const line of script.lines) if (needOf(line, research.materials, []) === 'source') out.push({check: '근거', where: `문장 ${line.id}`, message: '근거가 되는 자료가 없습니다'});
  for (const scene of runsOf(timeline.scenes)) for (const id of pickOf(scene)) {
    const m = media.find((x) => x.id === id), where = `${nameOf(scene)}, 자료 ${id ?? '없음'}`;
    if (!m) { out.push({check: '자료', where, message: '고른 자료가 없습니다'}); continue; }
    if (!allowed(m)) out.push({check: '이용 조건', where, message: '이용 조건을 확인하지 않은 자료입니다'});
    const missing = ([['credit', '화면에 적을 출처'], ['license', '이용 조건']] as const).filter(([k]) => !m[k].trim() && !(k === 'credit' && m.source === 'mine')).map(([, name]) => name);
    if (missing.length) out.push({check: '출처', where, message: `비어 있습니다: ${missing.join(', ')}`});
    let key = m.id;
    if (!m.drawn || m.file) {
      const file = m.file && path.join(dir, 'assets', m.file);
      if (!file || !fs.existsSync(file)) { out.push({check: '자료', where, message: `${m.file ?? '받은'} 파일이 없습니다`}); continue; }
      key = sha256(fs.readFileSync(file));
      if (key !== m.sha256) out.push({check: '자료', where, message: `${m.file}이 기록한 파일과 다릅니다`});
    }
    const before = seen.get(key);
    if (before) out.push({check: '되풀이', where, message: `장면 ${before}에서 이미 쓴 자료입니다`});
    else seen.set(key, scene.id);
    if (id === scene.pick && isShort(m, scene.start, scene.frames / FPS)) out.push({check: '클립 길이', where, message: `${(scene.frames / FPS).toFixed(1)}초를 채우지 못합니다`});
  }
  return out;
}
/** 영상 클립이 장면을 채우지 못하는가 */
export const isShort = (m: Media['media'][number], start: number, seconds: number) => m.kind === 'clip' && m.seconds !== null && !fitClip(m.seconds, start, seconds).enough;

const plain = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
const overlaps = (a: TextBox, b: TextBox) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

/** 말하는 것의 이름이나 숫자를 보이는 것이 일인 글 */
const isNaming = (a: Asset | undefined, text: string, marks: (string | undefined)[]) => marks.includes(text) || a?.kind === 'number' || a?.kind === 'route' || (a?.kind === 'map' && a.said !== undefined);
/** 합성하면서 잰 글자의 자리를 본다 */
export function checkLayout(layout: FrameLayout[], timeline: Timeline, assets: Record<string, Asset>, channel: Channel, orientation: Orientation): Problem[] {
  const out: Problem[] = [], safe = SAFE[orientation], {caption: spot} = channel, told = new Set<string>(), measured = new Set(layout.map((l) => l.frame)), marks = timeline.scenes.map((s) => s.mark?.name);
  let tries = 0;
  for (const scene of timeline.scenes) if (!measured.has(checkedFrame(scene))) out.push({check: '글자 자리', where: nameOf(scene), message: '글자의 자리를 재지 못했습니다'});
  for (const {frame, texts} of layout) {
    if (told.size >= MOST || tries >= TRIES) { out.push({check: '글자 자리', where: '전체', message: `찾은 것이 많아 처음 ${told.size}개만 적었습니다`}); break; }
    const scene = timeline.scenes.findLast((s) => s.from <= frame)!, where = `${nameOf(scene)}, ${(frame / FPS).toFixed(1)}초`, add = (check: string, message: string) => {
      if (told.size >= MOST || ++tries > TRIES) return;
      const key = JSON.stringify([scene.id, check, message]);
      if (!told.has(key)) { told.add(key); out.push({check, where, message}); }
    };
    const caption = texts.find((t) => t.role === 'caption');
    // 자막은 옮긴 경계가 아니라 말하는 때를 따른다
    if (!caption) { if (!timeline.scenes.some((s) => s.look?.hidden && s.said.from <= frame && frame < s.said.from + s.said.frames)) add('자막', '자막이 없습니다'); }
    else {
      if (caption.lines > spot.lines) add('자막', `자막이 ${caption.lines}줄입니다`);
      if (caption.right - caption.left > spot.width + 2) add('자막', `"${caption.text}"가 정한 폭을 넘습니다`);
    }
    if (scene.pick && isTold(assets[scene.pick], channel.credit.shown) && !texts.some((t) => t.role === 'credit')) add('출처', '화면에 출처가 없습니다');
    // 겹쳐 넘어가는 동안에는 앞뒤 장면의 글자가 함께 보인다. 자막과 출처만 본다
    const said = caption ? plain(caption.text) : '', isSaid = (text: string) => { const short = plain(text); return short.length > 1 && said.includes(short); }, still = scene.enter && frame < scene.from + scene.enter.frames ? texts.filter((t) => t.role !== 'screen') : texts;
    for (const t of still) {
      if (t.left < safe.left || t.right > safe.right || t.top < safe.top || t.bottom > safe.bottom) add(t.role === 'caption' ? '자막' : '글자 자리', `"${t.text}"가 안전한 자리 밖으로 나갑니다`);
      if (t.role === 'screen' && caption && !isNaming(assets[scene.pick ?? ''], t.text, marks) && isSaid(t.text)) add('같은 말', `화면의 "${t.text}"가 자막에도 있습니다`);
    }
    still.forEach((a, n) => still.slice(n + 1).forEach((b) => { if (overlaps(a, b)) add('글자 자리', `"${a.text}"와 "${b.text}"가 겹칩니다`); }));
  }
  // 자막을 차례로 이은 것이 말하는 글과 같아야 한다
  const shown = layout.map((l) => plain(l.texts.find((t) => t.role === 'caption')?.text ?? '')).filter((t, i, all) => t !== all[i - 1]).join('');
  const want = timeline.scenes.filter((s) => !s.look?.hidden).map((s) => plain(s.caption.text ?? s.text)).join('');
  if (layout.length && shown !== want) out.push({check: '자막', where: '전체', message: '자막의 글이 대사와 다릅니다'});
  return out;
}

/** 완성 파일을 다시 열어 잰다 */
export async function checkFile(file: string, orientation: Orientation, frames: number, /** 일부러 쉬는 곳(초). 여기는 조용해도 된다 */ rests: {from: number; to: number}[] = []) {
  const out: Problem[] = [], where = path.basename(file), want = SIZE[orientation], seconds = frames / FPS;
  const {stdout} = await ff('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,pix_fmt,color_space:format=duration', '-of', 'json', file]);
  const info = JSON.parse(stdout) as {format: {duration: string}; streams: {codec_type: string; width?: number; height?: number; r_frame_rate?: string; pix_fmt?: string; color_space?: string}[]};
  const video = info.streams.find((s) => s.codec_type === 'video'), length = Number(info.format.duration);
  if (video?.width !== want.width || video.height !== want.height) out.push({check: '해상도', where, message: `${video?.width}×${video?.height}입니다. ${want.width}×${want.height}이어야 합니다`});
  if (video?.r_frame_rate !== `${FPS}/1` || !COLORS.includes(video.pix_fmt ?? '') || video.color_space !== 'bt709') out.push({check: '형식', where, message: `${video?.r_frame_rate}, ${video?.pix_fmt}, ${video?.color_space}`});
  if (!(Math.abs(length - seconds) <= LENGTH_GAP)) out.push({check: '길이', where, message: `${length}초입니다. 편집표는 ${seconds.toFixed(2)}초입니다`});
  const measured = {seconds: length, size: `${video?.width}x${video?.height}`, color: video?.color_space, lufs: NaN, peak: NaN, longestSilence: NaN};
  if (!info.streams.some((s) => s.codec_type === 'audio')) return {problems: [...out, {check: '소리', where, message: '소리가 없습니다'}], measured};

  const {input_i, input_tp} = await measureLoudness(file);
  measured.lufs = Number(input_i);
  measured.peak = Number(input_tp);
  if (!(Math.abs(measured.lufs - TARGET.lufs) <= LOUDNESS_GAP)) out.push({check: '소리 크기', where, message: `${input_i} LUFS입니다. ${TARGET.lufs}에서 ${LOUDNESS_GAP} 안이어야 합니다`});
  if (!(measured.peak <= -0.5)) out.push({check: '소리 크기', where, message: `가장 큰 소리가 ${input_tp} dBTP라 찢어질 수 있습니다`});
  const {stderr} = await ff('ffmpeg', ['-hide_banner', '-i', file, '-vn', '-af', 'silencedetect=noise=-40dB:d=0.2', '-f', 'null', '-']);
  const gaps = [...stderr.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map((m) => ({end: Number(m[1]), length: Number(m[2])}));
  measured.longestSilence = Math.max(0, ...gaps.map((g) => g.length));
  for (const g of gaps) if (g.length > LONGEST_SILENCE && !rests.some((r) => g.end - g.length >= r.from - 0.5 && g.end <= r.to + 0.5)) out.push({check: '무음', where, message: `${(g.end - g.length).toFixed(1)}초부터 ${g.length.toFixed(1)}초 동안 소리가 없습니다`});
  return {problems: out, measured};
}

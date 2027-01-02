import fs from 'node:fs';
import {z} from 'zod';
import type {FilmProps} from '../video/Film.tsx';
import {FPS} from '../video/input.ts';
import {framesToCheck} from '../video/layout.ts';
import type {Part, Seen} from './rooms.ts';

/** 접속한 브라우저가 잰 글자의 자리와 나뉜 자막. 위조할 수 있으므로 정말 나올 수 있는 만큼만 남긴다. 그대로 믿으면 점검(check.ts)이 서버 전체를 붙든다 */

/** 한 장의 글자 상자, 상자 하나의 글자 수, 영상 1초에 재는 장의 수. 가장 복잡한 화면(겹쳐 넘어가는 두 장면의 견주는 숫자, 출처, 로고, 자막)이 15개 안팎이고, 문장 하나는 LIMITS.caption(400자)까지다. 재는 장은 장면과 자막마다 하나라 1초에 둘을 넘기 어렵다 */
const BOXES = 20, LETTERS = 400, SHOTS = 4;
// 글이 없는 상자의 자리는 재지지 않아 null로 온다. 계산할 때 0으로 치는 것과 같게 한다
const at = z.number().nullable().transform((n) => n ?? 0), Box = z.object({role: z.string().max(40), text: z.string(), lines: z.number(), size: z.number(), left: at, top: at, right: at, bottom: at});
export const Done = z.object({layout: z.array(z.object({frame: z.int().min(0), texts: z.array(Box)})), captions: z.array(z.object({id: z.string().max(60), scene: z.string().max(60), lines: z.array(z.string()), from: z.int().min(0), frames: z.int().min(0)}))});

type Scenes = FilmProps['timeline']['scenes'];
const wordsOf = ({caption, text}: Scenes[number]) => caption.text ?? text, lettersIn = (s: string) => s.replace(/\s/g, '').length;
/** 한 구간의 기록이 가질 수 있는 가장 큰 크기. 자막은 영상 전체의 것이 구간마다 함께 온다. 글자는 4바이트까지, 자막은 8자에 하나까지로 넉넉히 본다 */
export const mostSeen = ({timeline}: FilmProps) => 512 * 1024 + timeline.scenes.reduce((n, s) => { const {length} = wordsOf(s); return n + 4 * length + 110 * (Math.ceil(length / 8) + 2); }, 0);

/** 같은 장은 마지막으로 잰 것만 남긴다 */
const layoutIn = (layout: Seen['layout'], {first, last}: Part, isWanted: (frame: number) => boolean) => [...new Map(layout.filter((l) => l.frame >= first && l.frame <= last && isWanted(l.frame)).map((l) => [l.frame, l])).values()]
  .slice(0, Math.ceil(((last - first + 1) / FPS) * SHOTS)).map(({frame, texts}) => ({frame, texts: texts.slice(0, BOXES).map((t) => ({...t, text: t.text.slice(0, LETTERS)}))}));

/** 받은 것에서 이 구간의 것만 추린다. 재기로 한 장만 하나씩, 자막은 대본에 있는 글자 수까지만 */
export function cleanSeen({layout, captions}: Seen, {timeline}: FilmProps, part: Part): Seen {
  const scenes = new Map(timeline.scenes.map((s) => [s.id, {...s.said, left: lettersIn(wordsOf(s))}])), ids = new Set<string>();
  const real = captions.filter((c) => {
    const s = scenes.get(c.scene), n = c.lines.reduce((all, l) => all + lettersIn(l), 0);
    if (!s || !n || n > s.left || ids.has(c.id) || c.from < s.from || c.from + c.frames > s.from + s.frames) return false;
    s.left -= n; ids.add(c.id);
    return true;
  });
  const frames = new Set(framesToCheck(timeline, real));
  return {layout: layoutIn(layout, part, (f) => frames.has(f)), captions: real.filter((c) => c.from >= part.first && c.from <= part.last)};
}
/** 멈추기 전에 만들어 둔 구간의 기록. 없거나, 읽을 수 없거나, 있을 수 없는 크기면 null이고 그 구간을 다시 그린다 */
export function keptSeen(file: string, props: FilmProps, part: Part): Seen | null {
  try {
    if (fs.statSync(file).size > mostSeen(props)) return null;
    const {layout, captions} = Done.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    // 앞 구간에서 시작한 자막은 여기에 적혀 있지 않아, 재기로 한 장인지는 받을 때만 본다
    return {layout: layoutIn(layout, part, () => true), captions};
  } catch { return null; }
}

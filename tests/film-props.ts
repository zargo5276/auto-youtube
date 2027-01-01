import {sideOf} from '../src/look.ts';
import {shapeOf} from '../src/server/map.ts';
import type {FilmProps} from '../src/video/Film.tsx';
import {assetOf} from '../src/video/input.ts';
import {timelineWith, type Try, type Whole} from '../src/video/rows.ts';
import {channelOf} from '../src/video/template.ts';

type Data = Whole & {research: {materials: Parameters<typeof assetOf>[1]}};
/** GET /projects/:p의 답을 틀(Film)이 받는 값으로. filmPage의 files에 그 영상의 폴더를 준다 */
export function filmProps(data: Data, change: Try = {}): FilmProps {
  const {timeline, look} = timelineWith(data, change), {project, media, research} = data, orientation = change.side ?? sideOf(project), used = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])), mine = media.media.filter((m) => used.has(m.id));
  return {
    channel: channelOf(look, orientation), orientation, timeline, narration: [], logo: look.logo.kind === 'image' ? `/files/${look.logo.file}` : null, back: look.caption.back.kind === 'image' ? `/files/${look.caption.back.file}` : null,
    assets: Object.fromEntries(mine.flatMap((m) => { const a = assetOf(m, research.materials, () => `/files/assets/${m.file}`); return a ? [[m.id, a]] : []; })),
    maps: Object.fromEntries(mine.flatMap((m) => { const shape = m.drawn && 'region_at' in m.drawn && shapeOf(m.drawn); return shape ? [[m.id, shape]] : []; })),
  };
}

import {message} from '../ai/message.ts';
import {aboutOf, captionSpot, insteadOf, isReal, NO_ORDER, orderText, type About, type Kind} from '../order.ts';
import {castOf, fakeIn, peopleIn} from '../real.ts';
import {LIMITS, sideOf, spotName, TONES} from '../look.ts';
import type {AiMade} from '../schema.ts';
import {ask} from './connect/ask.ts';
import {AppError, readProject} from './files.ts';
import {twice} from './story.ts';
import {partsOf, viewOf} from './view.ts';

/** AI 이미지 주문 글을 AI에게 다듬게 한다. 장면을 고치지 않고 제안만 돌려준다. 바로 만든 글은 src/order.ts에 있다 */

export function aboutScene(id: string, scene: string): About {
  const project = readProject(id), parts = partsOf(project), {board} = viewOf(parts), about = aboutOf(board, parts.scenes.scenes, scene, {mood: project.brief?.tone.value ?? null, look: parts.edit.look, side: sideOf(project)});
  if (!about) throw new AppError('not_found', '없는 장면입니다', '화면을 새로 고쳐 주세요.');
  return about;
}

/** 이용자가 밖의 AI로 만들어 온 것의 기록. 쓴 주문 글은 지금 그 장면의 글이다. 종류는 파일을 열어 봐야 안다 */
export function madeOutside(id: string, scene: string, tool: string): (kind: Kind) => AiMade {
  const about = aboutScene(id, scene);
  return (kind) => ({tool, model: null, prompt: orderText(kind, about).text.slice(0, LIMITS.order), scene, made: new Date().toISOString().slice(0, 10), label: true});
}

export async function polishOrder(id: string, sceneId: string, signal?: AbortSignal) {
  const about = aboutScene(id, sceneId), {scenes} = partsOf(readProject(id)).scenes, row = scenes.find((s) => s.id === sceneId)!, order = about.scene.order ?? NO_ORDER, spot = captionSpot(about), wish = isReal(row) ? insteadOf(order) : order.wish.trim(), real = isReal(row) && !wish, cast = castOf(readProject(id), scenes), people = [...new Set(cast.flatMap((s) => s.people))];
  const given = {
    real, text: row.text, shows: isReal(row) && wish ? undefined : row.shows, wish, prefer: row.prefer.join(', '), avoid: row.avoid.join(', '), before: about.before, after: about.after, mood: order.mood ? about.mood : undefined, color: TONES[about.look.tone],
    screen: about.side === 'landscape' ? '16:9 가로' : '9:16 세로', caption_spot: spot && spotName(spot, about.side), seconds: Math.ceil(about.seconds), people: people.length ? people : undefined,
  };
  const {answer, problems} = await twice(
    (note) => ask('order', message(given, {}, `주문 글을 쓴다.${note}`), {project: id, signal}),
    (a) => {
      const all = [a.image, a.clip, ...a.instead.map((x) => x.shows)].filter((x) => x !== null), names = peopleIn(all.join('\n'), cast), fake = fakeIn(all.join('\n'), isReal(row));
      return [
        ...(names.length ? [`실제 인물의 이름이 들어 있다: ${names.join(', ')}`] : []), ...(fake ? [`실제 기록으로 보이게 하는 말이 있다: ${fake}`] : []), ...all.filter((x) => x.length > LIMITS.order).map(() => '글이 너무 길다'),
        ...(real ? (a.instead.length ? [] : ['대신 보여 줄 것이 없다']) : a.image?.trim() && a.clip?.trim() ? [] : ['주문 글이 비어 있다']),
      ];
    },
  );
  if (problems.length) throw new AppError('broken', '쓸 수 있는 주문 글을 받지 못했습니다', '다시 요청하거나 지금 글을 직접 고쳐 주세요.');
  return real ? {image: null, clip: null, instead: answer.instead.slice(0, 3).map((x) => ({...x, shows: x.shows.slice(0, LIMITS.wish)}))} : {...answer, instead: []};
}

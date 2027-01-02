import {plain, type Credit, type FilmFile, type Media, type Voice} from '../schema.ts';
import {NAME} from './public.ts';
import {VOICE} from './view.ts';

/** 완성 파일의 AI 표시 (docs/41 7-9). 음성은 언제나 AI가 읽으므로 모든 영상에 적는다 */

/** AI로 만든 그림과 영상이 나오는 장면. AI가 아닌 것은 뺀다 */
const made = (credits: Credit[]) => credits.filter((c) => c.ai && c.scenes.length > 0);
/** MP4 정보(comment, description)에 담는 글. 이메일이나 주제, 만든 사람은 적지 않는다. 전에 저장한 이름에 제어 글자가 있어도 만들 수 있게 여기서 한 번 더 뺀다 */
export function markText(credits: Credit[], media: Media['media'], {mine}: Voice, name: string | null | undefined) {
  const scenes = made(credits).map((c) => { const ai = media.find((m) => m.id === c.id)?.ai; return `${c.scenes.map((n) => `${n}번`).join(', ')}(${[ai?.tool, ai?.model].filter(Boolean).join(' ') || '만든 도구를 알 수 없음'})`; });
  return plain([`AI로 만든 음성이 들어 있습니다. ${name || NAME}에서 만듦.`, `음성 모델: ${mine ? mine.model : VOICE.model}.`, ...(scenes.length ? [`AI로 만든 장면: ${scenes.join(', ')}.`] : [])].join(' '));
}
/** 다운로드할 때 한 번 보일 글. 파일에 적지 않던 때에 만든 영상이면 그 말은 뺀다 */
export function noticeOf(film: Pick<FilmFile, 'marked' | 'credits'>, credits: Credit[]) {
  const scenes = [...new Set(made(film.credits ?? credits).flatMap((c) => c.scenes))].sort((a, b) => a - b);
  return {/** 파일의 정보에도 적었는가 */ marked: film.marked, /** AI로 만든 그림이나 영상이 나오는 장면 */ scenes, text: ['이 영상의 음성은 AI로 만들었습니다.', ...(scenes.length ? [`${scenes.map((n) => `${n}번`).join(', ')} 장면의 그림도 AI로 만들었습니다.`] : []), ...(film.marked ? ['파일 정보에도 적어 두었습니다.'] : []), '올릴 때 설명 글을 함께 붙여 주세요.'].join(' ')};
}

import type {Job, JobKind, Project} from '../schema.ts';
import {unsearched, waitsRefine} from './asks.ts';
import {BY_VISITOR} from './account.ts';
import {AppError, listProjects, lostVideos, readFilm, readJob, readProject} from './files.ts';
import {filmLeft} from './limits.ts';
import {spentAll} from './usage.ts';
import {partsOf, viewOf} from './view.ts';

/** 단계와 다음 할 일은 저장하지 않고 파일에서 계산한다 */

export const STEPS = ['topic', 'script', 'scenes', 'edit', 'done'] as const;
export type Step = (typeof STEPS)[number];
/** 영상을 열면 보일 화면 */
export type Page = 'topic' | 'brief' | 'directions' | 'outline' | 'script' | 'ask' | 'check' | 'compare' | 'scenes' | 'edit' | 'done';

type Say = readonly [stage: string, title: string, next: string];
const WORKING: Record<JobKind, Say> = {
  research: ['자료 조사 중', '자료를 조사하고 있습니다', '끝나면 이야기 방향 3개가 나옵니다.'], more: ['자료 검색 중', '자료를 더 찾고 있습니다', '끝나면 찾은 자료에 더해집니다.'],
  outline: ['구성 작성 중', '제목과 구성을 만들고 있습니다', '끝나면 순서와 길이를 고칠 수 있습니다.'], script: ['대본 작성 중', '대본을 작성하고 있습니다', '끝나면 문장을 고치고 사실을 확인합니다.'],
  facts: ['사실 확인 중', '문장마다 근거를 찾고 있습니다', '끝나면 맞는 문장을 한꺼번에 확인할 수 있습니다.'],
  dub: ['더빙 중', '대본을 더빙하고 있습니다', '끝나면 대사의 시각이 확정됩니다.'], refine: ['요청 정리 중', '요청을 검색 내용으로 정리하고 있습니다', '끝나면 검색할 내용을 확인합니다.'], compare: ['자료 비교 중', '바뀔 장면의 자료를 비교하고 있습니다', '끝나면 바꿀 장면을 고릅니다.'], find: ['검색 중', '장면마다 자료를 찾고 있습니다', '끝나면 고른 자료를 확인합니다.'], render: ['영상 만드는 중', '영상을 만들고 있습니다', BY_VISITOR ? '만드는 창을 열어 두면 계속 진행됩니다.' : '창을 닫아도 계속 진행됩니다.'],
};

export function stateOf(project: Project, job: Job | null, parts = partsOf(project), view = viewOf(parts)) {
  const {research, script} = parts, running = job?.state === 'running' ? job.kind : null;
  const stopped = job !== null && ['failed', 'interrupted', 'limited'].includes(job.state);
  const film = readFilm(project.id), fresh = film !== null && (film.from === view.film.from || film.from === view.film_was), halted = stopped && job.kind === 'render';
  const {source, check, fix} = view.left, left = source + check + fix, stale = view.lines.filter((l) => l.voice === 'stale').length;
  const toCheck = view.board.filter((b) => b.why).length, waiting = view.board.filter((b) => !b.searched).length, found = view.board.some((b) => b.searched), scripted = script.lines.length > 0 && (!left || found) && view.confirmed && (view.dubbed || (found && !view.lines.some((l) => l.voice === 'none')));
  // 완성한 뒤에 적기만 하고 검색하지 않은 요청이 있어도, 모양을 고치는 사람을 요청 화면으로 돌려보내지 않는다
  const asked = view.asked || film !== null;
  const page: Page = running === 'render' || (running === null && (fresh || halted)) ? 'done' : running === 'refine' ? 'ask' : running === 'compare' ? 'compare' : running === 'find' ? 'scenes' : scripted && running === null ? (asked && found ? (left || stale || waiting || toCheck ? 'scenes' : 'edit') : parts.asks.asks.length && !waitsRefine(parts.asks) ? 'check' : 'ask')
    : running === 'script' || running === 'facts' || running === 'dub' || script.lines.length ? 'script' : running === 'outline' || script.sections.length ? 'outline' : running === 'research' || research.from !== null ? 'directions' : project.brief ? 'brief' : 'topic';
  const [stage, title, next]: Say = running ? WORKING[running]
    : page === 'done' ? ['완성', '영상이 완성되었습니다', '파일을 다운로드할 수 있습니다.']
    : page === 'brief' ? ['세부 정하기', '세부 항목을 정하는 중입니다', '정하면 자료를 조사합니다.']
    : page === 'topic' ? ['주제 입력', '주제를 입력하는 중입니다', '방향과 구성을 정하면 대본을 작성합니다.']
    : research.status === 'need_material' && !script.lines.length ? ['자료 부족', '이 주제는 자료가 부족합니다', '글이나 사진을 추가하거나 주제를 바꿔 주세요.']
    : page === 'directions' ? ['방향 선택', '이야기 방향을 골라 주세요', '방향을 고르면 제목과 구성을 만듭니다.']
    : page === 'outline' ? ['구성', '제목과 구성을 확인해 주세요', '확인하면 대본을 작성합니다.']
    : page === 'ask' ? ['장면별 요청', '원하는 화면이 있으면 적어 주세요', '비워 두면 AI가 알아서 찾습니다.']
    : page === 'check' ? ['검색 내용 확인', '검색할 내용을 확인해 주세요', '확인하면 장면마다 자료를 찾습니다.']
    : page === 'edit' ? (view.watched ? ['영상 만들기 가능', '영상을 만들 수 있습니다', '영상 만들기를 누르면 완성 파일이 나옵니다.'] : ['미리보기 필요', '영상의 모양을 확인할 차례입니다', film ? '바뀐 장면을 확인하고 영상을 다시 만듭니다.' : '끝까지 확인하면 영상을 만들 수 있습니다.'])
    : page === 'scenes' ? (left ? [`문장 확인 ${left}개`, `확인할 문장이 ${left}개 있습니다`, '고친 대사가 근거와 맞는지 확인해 주세요.'] : stale ? [`음성 ${stale}개 필요`, `다시 더빙할 문장이 ${stale}개 있습니다`, '바뀐 문장만 다시 만듭니다.'] : waiting ? [`검색 남음 ${waiting}개`, `자료를 찾지 않은 장면이 ${waiting}개 있습니다`, '이어서 검색해 주세요.'] : [`확인 필요 ${toCheck}개`, `확인할 장면이 ${toCheck}개 있습니다`, '고른 자료가 맞는지 확인해 주세요.'])
    : left ? [`확인 필요 ${left}개`, `확인할 문장이 ${left}개 있습니다`, '모두 확인하면 더빙할 수 있습니다.']
    : stale ? [`음성 ${stale}개 필요`, `다시 더빙할 문장이 ${stale}개 있습니다`, '바뀐 문장만 다시 만듭니다.']
    : view.dubbed ? ['대본 확정 필요', '바뀐 대본을 확정해 주세요', '전체 더빙을 누르면 확정합니다.']
    : ['더빙 필요', '목소리를 골라 더빙해 주세요', '더빙하면 대사의 시각이 확정됩니다.'];
  return {
    status: stopped ? ('stopped' as const) : fresh ? ('done' as const) : ('ing' as const),
    /** 어디까지 갈 수 있나 */
    step: (film || page === 'done' ? 'done' : page === 'edit' ? 'edit' : ['ask', 'check', 'compare', 'scenes'].includes(page) ? 'scenes' : page === 'script' ? 'script' : 'topic') as Step,
    page, stage,
    /** 적어 두고 검색하지 않은 요청. 완성한 뒤에 적으면 할 일로 이끌지 않으므로 따로 알린다 */
    asks: found ? unsearched(parts, view.asked) : 0,
    say: stopped ? [job.error?.message ?? '작업이 중간에 멈췄습니다', job.error?.next ?? '지금까지 한 것은 저장되어 있습니다. 이어서 할 수 있습니다.'] as const : [title, next] as const,
  };
}

export type VideoCard = ReturnType<typeof cardOf> & {spent: {usd: number; unknown: number}};
function cardOf(id: string) {
  const project = readProject(id), job = readJob(id), {title, format, updated, target_seconds} = project, parts = partsOf(project), view = viewOf(parts);
  const first = parts.scenes?.scenes.map((s) => parts.media.media.find((m) => m.id === s.pick)).find((m) => m?.thumb);
  return {
    thumb: first?.id ?? null,
    id, title, format, updated, /** 이 쇼츠를 만든 롱폼의 제목 */ from: project.origin?.title ?? null, seconds: view.dubbed ? Math.round(view.total) : target_seconds, /** 완성 영상이 저절로 지워지는 때와 남은 날. 지우지 않는 영상은 null */ film_left: filmLeft(id), ...stateOf(project, job, parts, view),
    progress: job && job.total > 0 ? {done: job.done, total: job.total} : null,
  };
}

/** 내 영상. 폴더를 읽어 만든 목록이라 폴더를 옮기거나 되돌리면 그대로 따라온다 */
export function home() {
  const spent = spentAll(), videos: VideoCard[] = [], broken: {id: string; message: string}[] = [];
  for (const id of listProjects()) {
    try {
      videos.push({...cardOf(id), spent: spent.get(id) ?? {usd: 0, unknown: 0}});
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      broken.push({id, message: e.message});
    }
  }
  videos.sort((a, b) => b.updated.localeCompare(a.updated));
  return {videos, broken, lost: lostVideos(videos)};
}

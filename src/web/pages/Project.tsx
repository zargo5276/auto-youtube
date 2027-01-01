import {Link, Redirect, useLocation} from 'wouter';
import {useProject, type ProjectData} from '../api.ts';
import {canPlay} from '../board.tsx';
import {HomeFrame} from '../frame.tsx';
import {Current, useTools, type Page} from '../project.tsx';
import {isTour} from '../tour.tsx';
import {Notice} from '../ui.tsx';
import {Ask} from './Ask.tsx';
import {Brief} from './Brief.tsx';
import {Check} from './Check.tsx';
import {Compare} from './Compare.tsx';
import {Directions} from './Directions.tsx';
import {Done} from './Done.tsx';
import {Edit} from './Edit.tsx';
import {Material} from './Material.tsx';
import {Outline} from './Outline.tsx';
import {Play} from './Play.tsx';
import {Scenes} from './Scenes.tsx';
import {Script} from './Script.tsx';
import {Shorts} from './Shorts.tsx';
import {Topic} from './Topic.tsx';

export function Project({id, page}: {id: string; page: string}) {
  const {data, error} = useProject(id);
  if (data) return <Pages id={id} data={data} page={page} />;
  return (
    <HomeFrame title="내 영상">
      <div style={{padding: 28}}>{error && <Notice tone="bad" icon="warn" title={error.message}>{'next' in error && String(error.next)} <Link href="/">내 영상으로 돌아가기</Link></Notice>}</div>
    </HomeFrame>
  );
}

const VIEWS: Record<Page, () => React.ReactNode> = {topic: () => <Topic />, brief: () => <Brief />, directions: () => <Directions />, outline: () => <Outline />, script: () => <Script />, ask: () => <Ask />, check: () => <Check />, compare: () => <Compare />, scenes: () => <Scenes />, material: () => <Material />, edit: () => <Edit />, play: () => <Play />, done: () => <Done />, shorts: () => <Shorts />};

/** 아직 만들지 않은 것의 화면은 열지 않고 지금 할 일의 화면으로 보낸다 */
function isOpen(page: Page, data: ProjectData) {
  const {research, script, job, view, asks, film} = data;
  const running = job?.state === 'running' ? job.kind : null;
  if (page === 'brief') return data.project.topic.trim() !== '';
  if (page === 'directions') return research.from !== null || running === 'research';
  if (page === 'outline') return script.sections.length > 0 || running === 'outline';
  if (page === 'script') return script.lines.length > 0 || running === 'script';
  // 자료 단계는 확정한 대본과 음성의 시각이 있어야 한다
  // 장면을 편집하다 대사를 고치면 음성을 다시 만들 때까지도 그대로 볼 수 있다
  const searched = view.board.some((b) => b.searched), ready = view.confirmed && (view.dubbed || canPlay(data));
  if (page === 'ask') return ready || running === 'refine';
  if (page === 'check') return ready && running !== 'refine' && !asks.asks.some((a) => a.refined === null && a.use !== 'raw');
  if (page === 'compare') return running === 'compare' || (ready && (data.trials.fresh || data.trials.rows.length > 0));
  if (page === 'scenes') return running === 'find' || (ready && (job?.kind === 'find' || searched));
  if (page === 'material') return ready && searched && running !== 'find';
  if (page === 'edit' || page === 'play') return canPlay(data) && running !== 'find';
  // 고치고 다시 만들지 않은 영상과 세로 영상은 바꿀 수 없다
  if (page === 'shorts') return data.project.format === 'long' && data.state.status === 'done' && !isTour(data.project.id);
  if (page === 'done') return running === 'render' || film !== null || (job?.kind === 'render' && ['failed', 'interrupted', 'limited'].includes(job.state));
  return true;
}

function Pages({id, data, page}: {id: string; data: ProjectData; page: string}) {
  const [, navigate] = useLocation(), known = Object.hasOwn(VIEWS, page) ? (page as Page) : null;
  const tools = useTools(id, data, known ?? 'topic', (to) => navigate(`/p/${id}/${to}`));
  if (!known || !isOpen(known, data)) return <Redirect to={`/p/${id}/${data.state.page}`} replace />;
  return <Current value={tools}>{VIEWS[known]()}</Current>;
}

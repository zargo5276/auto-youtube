import {useQuery} from '@tanstack/react-query';
import {Link} from 'wouter';
import type {Alike as Found} from '../../alike.ts';
import {read, server} from '../api.ts';
import {useCurrent} from '../project.tsx';
import {isTour} from '../tour.tsx';
import {Button, toast} from '../ui.tsx';
import {wantItem} from '../want.ts';
import css from './Outline.module.css';

/** 구성 화면의 알림 둘: 최근 영상과 겹치는 것, 내 관점을 적자는 권유. 어느 것도 다음으로 가는 길을 막지 않는다 */
export function Alike() {
  const t = useCurrent(), {script, edit} = t.data, rows = script.sections.map((s) => `${s.id}${s.name}`).join('\n');
  const {data} = useQuery({queryKey: ['alike', t.id, rows, script.lines[0]?.text ?? '', edit.template?.id ?? ''], queryFn: () => read(server.projects[':p'].alike.$get({param: {p: t.id}})).then((r) => r.alike as Found | null), enabled: !isTour(t.id) && script.sections.length > 0, placeholderData: (old, last) => (last?.queryKey[1] === t.id ? old : undefined)});
  if (!data) return null;
  const last = script.sections.at(-1)!, front = async () => { if (await t.editSections((all) => [all.at(-1)!, ...all.slice(0, -1)])) toast(`“${last.name}” 구간을 맨 앞으로 옮겼습니다`, t.undo); };
  const [first] = data.with, more = data.with.length - 1, order = first!.order, what = [order ? `${order.slice(0, 3).join(', ')}${order.length > 3 ? ` 등 ${order.length}구간` : ''}` : `${first!.start} 시작`, first!.template && '같은 템플릿'].filter(Boolean).join('. ');
  return (
    <div className={css.alike} role="note">
      <div><p><b>최근 영상과 {order ? '이야기 순서가' : '시작 방식이'} 겹칩니다</b> <Link href={`/p/${first!.id}/open`}>{first!.title}</Link>{more > 0 && ` 외 ${more}편`}: {what}</p>
        <p>{data.try}를 권합니다. 그대로 만들어도 됩니다.</p></div>
      {data.front && <Button size="small" icon="up" disabled={t.running !== null} onClick={front}>“{last.name}”부터 시작하기</Button>}
    </div>
  );
}

/** 관점을 직접 적었는가. AI가 추천한 보기 가운데 고른 것은 아니다 */
export const isOwn = ({by, value, options}: {by: 'ai' | 'user'; value: string; options: string[]}) => by === 'user' && !options.includes(value);
export function MyAngle() {
  const t = useCurrent(), {brief} = t.data.project;
  if (!brief || isOwn(brief.angle) || t.data.script.lines.length || !t.data.script.sections.length || t.running !== null) return null;
  return (
    <div className={css.angle}>
      <p><b>이 이야기를 왜 하나요?</b> 지금 관점은 AI가 추천한 “{brief.angle.value}”입니다. 내 생각을 한 줄로 적으면 대본이 그 관점을 따라갑니다. 적은 뒤에는 방향을 고르고 구성을 다시 만듭니다. 그대로 두어도 됩니다.</p>
      <Button size="small" icon="pen" onClick={() => { wantItem('angle'); t.go('brief'); }}>관점 직접 적기</Button>
    </div>
  );
}

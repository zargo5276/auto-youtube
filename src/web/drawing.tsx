import {useEffect, useState} from 'react';
import {Link, useLocation} from 'wouter';
import {useDoing} from './api.ts';
import {begin, closeWhy, startDrawing, takeOver, useDrawState, useWhy} from './draw.ts';
import css from './draw.module.css';
import {Bell, Later, useUsual} from './later.tsx';
import {DRAWS, SITE} from './site.ts';
import {Button, Dialog, Notice, Spinner, ui} from './ui.tsx';

/** 영상을 그리는 숨은 화면과 작은 표시. 어느 화면에 있든 떠 있게 App에 하나만 둔다 */
export const Drawing = () => <><Bell />{DRAWS && <Artist />}</>;
function Artist() {
  const job = useDoing(), why = useWhy(), state = useDrawState(), [at] = useLocation(), [key, setKey] = useState<string | null>(null);
  const project = job?.kind === 'render' && job.state === 'running' ? job.project : null, mine = state === 'mine', home = `/p/${project}/done`;
  useEffect(() => { if (!project) return; const stop = startDrawing(project, setKey); return () => { stop(); setKey(null); }; }, [project]);
  // 창을 닫으면 만들기가 쉰다. 닫기 전에 브라우저가 묻게 하고, 그동안 PC의 화면이 꺼져 잠들지 않게 한다
  useEffect(() => {
    if (!mine) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    let lock: WakeLockSentinel | null = null, over = false;
    const awake = () => { if (!document.hidden) void navigator.wakeLock?.request('screen').then((l) => { if (over) void l.release(); else lock = l; }, () => {}); };
    awake();
    window.addEventListener('beforeunload', ask);
    document.addEventListener('visibilitychange', awake);
    return () => { over = true; void lock?.release(); window.removeEventListener('beforeunload', ask); document.removeEventListener('visibilitychange', awake); };
  }, [mine]);
  return (
    <>
      {key && <iframe key={key} className={css.canvas} src={`/render.html#${key}`} title="영상을 만드는 중" aria-hidden tabIndex={-1} onLoad={(e) => void begin(key, e.currentTarget.contentWindow as Window & typeof globalThis)} />}
      {project && mine && at !== home && <Link href={home} className={css.chip}><Spinner />영상 만드는 중{job?.total ? ` ${Math.round((job.done / job.total) * 100)}%` : ''}</Link>}
      {why && <Dialog title={why.title} width={460} onClose={closeWhy} foot={<Button look="primary" onClick={closeWhy}>닫기</Button>}><p>{why.text}</p></Dialog>}
    </>
  );
}

/** 만드는 중 화면의 안내: 보통 걸리는 시간, 창을 열어 두어야 하는가, 끝나면 알림 받기. 이 창이 그리는지에 따라 다르다 */
export function DrawNote() {
  const usual = useUsual(), waits = useDoing()?.ahead != null;
  return <>{!waits && <p className={ui.s} style={{marginTop: 14}}>{usual}.</p>}{DRAWS ? <Keep /> : <p className={ui.s} style={{marginTop: waits ? 14 : 4}}>창을 닫아도 계속 진행됩니다.{!SITE && ' 그동안 PC가 조금 느려질 수 있습니다.'}</p>}<Later /></>;
}
function Keep() {
  const state = useDrawState();
  if (state === 'other') return <div style={{marginTop: 14}}><Notice icon="info" title="다른 창에서 만들고 있습니다">그 창을 열어 두면 계속 진행됩니다. 그 창을 닫았거나 찾을 수 없으면 이 창에서 이어 주세요.<br /><Button size="small" onClick={takeOver}>이 창에서 만들기</Button></Notice></div>;
  if (state === 'unable') return <div style={{marginTop: 14}}><Notice icon="info" title="PC의 창에서 만들고 있습니다">이 기기에서는 진행만 볼 수 있습니다. PC의 창을 닫으면 멈춥니다.</Notice></div>;
  return <div style={{marginTop: 14}}><Notice icon="info" title="이 창을 열어 두세요">영상은 이 PC의 브라우저가 만듭니다. 사이트의 다른 화면으로 옮겨도 계속되지만, 창을 닫거나 PC가 잠들면 멈춥니다. 창을 내리거나 다른 탭으로 가려도 되지만 조금 느려질 수 있습니다. 멈춰도 만든 부분은 남아 이어서 만들 수 있습니다.</Notice></div>;
}

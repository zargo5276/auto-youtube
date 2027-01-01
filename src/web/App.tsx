import {flushSync} from 'react-dom';
import {Redirect, Route, Router, Switch, type AroundNavHandler} from 'wouter';
import {useOnline} from './api.ts';
import css from './frame.module.css';
import {leaving} from './leave.ts';
import {Home} from './pages/Home.tsx';
import {NewTemplate} from './pages/NewTemplate.tsx';
import {Project} from './pages/Project.tsx';
import {Settings} from './pages/Settings.tsx';
import {Templates} from './pages/Templates.tsx';
import {Voices} from './pages/Voices.tsx';
import {PayDialog} from './pay.tsx';
import {SITE} from './site.ts';
import {Notice, Toast} from './ui.tsx';

/** 화면이 바뀔 때 왼쪽 메뉴와 위쪽 줄이 제자리에서 이어지게 한다 */
const aroundNav: AroundNavHandler = (navigate, to, options) => leaving(() => {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return navigate(to, options);
  // 넘어가는 중에 또 누르면 앞의 움직임은 건너뛴다. 그때 나오는 알림은 오류가 아니다
  document.startViewTransition(() => flushSync(() => navigate(to, options))).ready.catch(() => {});
});

export const App = () => (
  <Router aroundNav={aroundNav}>
    <Switch>
      <Route path="/"><Home /></Route>
      <Route path="/template"><Templates /></Route>
      <Route path="/template/new"><NewTemplate /></Route>
      <Route path="/voices"><Voices /></Route>
      <Route path="/settings"><Settings /></Route>
      <Route path="/p/:id/:page">{({id, page}) => <Project key={id} id={id} page={page} />}</Route>
      <Route><Redirect to="/" replace /></Route>
    </Switch>
    <Offline />
    <PayDialog />
    <Toast />
  </Router>
);

const Offline = () => (useOnline() ? null : <div className={css.offline}><Notice tone="bad" icon="warn" title={SITE ? '서버와 연결이 끊겼습니다' : '작업실이 꺼져 있습니다'}>{SITE ? '인터넷 연결을 확인해 주세요. 다시 연결되면 저절로 이어집니다.' : '시작.cmd를 다시 실행하면 저절로 이어집니다.'} 저장된 내용은 그대로 있습니다.</Notice></div>);

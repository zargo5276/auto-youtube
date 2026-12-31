import {flushSync} from 'react-dom';
import {Redirect, Route, Router, Switch, type AroundNavHandler} from 'wouter';
import {useOnline} from './api.ts';
import css from './frame.module.css';
import {Home} from './pages/Home.tsx';
import {Project} from './pages/Project.tsx';
import {Settings} from './pages/Settings.tsx';
import {Template} from './pages/Template.tsx';
import {Notice, Toast} from './ui.tsx';

/** 화면이 바뀔 때 왼쪽 메뉴와 위쪽 줄이 제자리에서 이어지게 한다 */
const aroundNav: AroundNavHandler = (navigate, to, options) => {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return navigate(to, options);
  // 넘어가는 중에 또 누르면 앞의 움직임은 건너뛴다. 그때 나오는 알림은 오류가 아니다
  document.startViewTransition(() => flushSync(() => navigate(to, options))).ready.catch(() => {});
};

export const App = () => (
  <Router aroundNav={aroundNav}>
    <Switch>
      <Route path="/"><Home /></Route>
      <Route path="/template"><Template /></Route>
      <Route path="/settings"><Settings /></Route>
      <Route path="/p/:id/:page">{({id, page}) => <Project key={id} id={id} page={page} />}</Route>
      <Route><Redirect to="/" replace /></Route>
    </Switch>
    <Offline />
    <Toast />
  </Router>
);

const Offline = () => (useOnline() ? null : <div className={css.offline}><Notice tone="bad" icon="warn" title="작업실이 꺼져 있습니다">시작.cmd를 다시 실행하면 저절로 이어집니다. 저장된 내용은 그대로 있습니다.</Notice></div>);

import {Redirect, Route, Router, Switch, useLocation, type AroundNavHandler} from 'wouter';
import {useOnline} from './api.ts';
import {Drawing} from './drawing.tsx';
import {Guard} from './broken.tsx';
import type {ReactNode} from 'react';
import './fonts/studio.css';
import css from './frame.module.css';
import {leaving} from './leave.ts';
import {moveTo} from './morph.ts';
import {Admin} from './pages/Admin.tsx';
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
  moveTo(() => navigate(to, options));
});

export const App = () => (
  <Router aroundNav={aroundNav}>
    <Screens><Switch>
      <Route path="/"><Home /></Route>
      <Route path="/template"><Templates /></Route>
      <Route path="/template/new"><NewTemplate /></Route>
      <Route path="/voices"><Voices /></Route>
      <Route path="/settings"><Settings /></Route>
      <Route path="/p/:id/:page">{({id, page}) => <Project key={id} id={id} page={page} />}</Route>
      {SITE && <Route path="/admin"><Admin /></Route>}
      {/* 없는 주소는 login.tsx의 Gate가 먼저 알린다 */}
      <Route><Redirect to="/" replace /></Route>
    </Switch></Screens>
    <Drawing />
    <Offline />
    <PayDialog />
    <Toast />
  </Router>
);

/** 화면 하나가 고장 나도 알림과 창은 남고, 다른 화면으로 옮기면 다시 그린다 */
const Screens = ({children}: {children: ReactNode}) => <Guard at={useLocation()[0]}>{children}</Guard>;

const Offline = () => (useOnline() ? null : <div className={css.offline}><Notice tone="bad" icon="warn" title={SITE ? '서버와 연결이 끊겼습니다' : '작업실이 꺼져 있습니다'}>{SITE ? '인터넷 연결을 확인해 주세요. 다시 연결되면 저절로 이어집니다.' : '시작.cmd를 다시 실행하면 저절로 이어집니다.'} 저장된 내용은 그대로 있습니다.</Notice></div>);

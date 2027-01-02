import {QueryClientProvider} from '@tanstack/react-query';
import {lazy, StrictMode, Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import './tokens.css';
import {client, connect} from './api.ts';
import {Guard} from './broken.tsx';
import {Door, Gate, loadApp, Missing} from './login.tsx';
import {SITE} from './site.ts';

// 서버 모드에서는 로그인한 뒤에 잇는다. 작업실의 프로그램과 글꼴도 그때 받는다
if (!SITE) connect();
const App = lazy(() => loadApp().then((m) => ({default: m.App}), () => ({default: Missing})));
const app = <Suspense fallback={null}><App /></Suspense>;
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={client}><Guard>{SITE ? <Door>{app}</Door> : <Gate>{app}</Gate>}</Guard></QueryClientProvider></StrictMode>);

import {QueryClientProvider} from '@tanstack/react-query';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {client, connect} from './api.ts';
import {App} from './App.tsx';
import {Door} from './login.tsx';
import {SITE} from './site.ts';
import './tokens.css';

// 서버 모드에서는 로그인한 뒤에 잇는다
if (!SITE) connect();
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={client}>{SITE ? <Door><App /></Door> : <App />}</QueryClientProvider></StrictMode>);

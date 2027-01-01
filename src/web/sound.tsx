import {useEffect, useRef, useState} from 'react';
import {LIMITS} from '../look.ts';
import type {Sound, SoundInfo} from '../schema.ts';
import {LICENSE_IDS, LICENSES, refusal, termsOf, type LicenseId} from '../sound.ts';
import {act, server, uploadProof, uploadSound} from './api.ts';
import css from './parts.module.css';
import {useCurrent} from './project.tsx';
import {Button, Dialog, Notice, Segmented, Spinner, ui} from './ui.tsx';

/** 음원을 넣거나 출처를 고친다. 받지 않는 조건이면 까닭을 바로 보인다 */

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
/** 맥에서 온 이름은 한글이 낱자로 나뉘어 있다 */
const titleOf = (file: File) => file.name.normalize('NFC').replace(/\.[^.]+$/, '').slice(0, LIMITS.soundText);
const infoOf = ({title, author, page_url, license, terms, content_id, received, ai}: Sound): SoundInfo => ({title, author, page_url, license, terms, content_id, received, ai});
/** 서버와 같은 지문. 같은 파일을 전에 올렸는지 본다 */
const shaOf = async (file: File) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
const CONTENT_ID = {unknown: '모름', no: '등록되지 않은 곡', yes: '등록된 곡'} as const, PROOF = '.pdf,.jpg,.jpeg,.png,.txt';

export function SoundDialog({kind, file, old, onClose, onDone}: {kind: Sound['kind']; file?: File; old?: Sound; onClose: () => void; onDone: (id: string, /** 파일이 끊겼는지 알 수 없다 */ unsure: boolean) => Promise<void>}) {
  const {id, refresh, data: {sounds}} = useCurrent(), name = kind === 'music' ? '음악' : '효과음', [busy, setBusy] = useState(false), [allowed, setAllowed] = useState(old !== undefined), [proof, setProof] = useState<File | null>(null), [failed, setFailed] = useState<{message: string; next: string} | null>(null);
  const [info, setInfo] = useState<SoundInfo>(() => (old ? infoOf(old) : {title: file ? titleOf(file) : '', author: '', page_url: null, license: kind === 'music' ? 'youtube' : 'own', terms: '', content_id: 'unknown', received: today(), ai: 'unknown'}));
  const set = (change: Partial<SoundInfo>) => { setInfo({...info, ...change}); setFailed(null); }, url = info.page_url?.trim() || null, badUrl = url !== null && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(url), sent = {...info, page_url: url, title: info.title.trim(), author: info.author.trim(), terms: info.terms.trim()}, no = refusal(sent), terms = termsOf(info.license);
  /** 전에 올린 같은 파일. 저장하면 그 줄이 바뀌므로 적어 둔 출처를 먼저 보인다 */
  const [again, setAgain] = useState<Sound | null>(null), [checking, setChecking] = useState(() => file !== undefined && globalThis.crypto?.subtle !== undefined && sounds.some((s) => s.kind === kind)), saved = old ?? again, stop = useRef(new AbortController()).current;
  useEffect(() => { if (checking) void shaOf(file!).then((sha) => { const same = sounds.find((s) => s.kind === kind && s.sha256 === sha); if (same) { setAgain(same); setInfo(infoOf(same)); } }).catch(() => { /* 읽지 못하면 올릴 때 서버가 알린다 */ }).finally(() => setChecking(false)); }, []);
  /** 올리는 중에 닫으면 전송을 끊는다. 서버는 받던 것을 버린다 */
  const close = () => { stop.abort(); onClose(); };
  const save = async () => {
    setBusy(true); setFailed(null);
    const made = old ? ((await act(server.projects[':p'].sounds[':s'].$patch({param: {p: id, s: old.id}, json: sent}))) ? {id: old.id, unsure: false} : null) : await uploadSound(id, file!, kind, sent, setFailed, stop.signal);
    if (stop.signal.aborted) return void refresh();
    // 음원은 들어갔고 증명 파일만 거절됐으면 그 까닭만 알린다
    if (made && proof) await uploadProof(id, made.id, proof, stop.signal);
    await refresh();
    if (made) { await onDone(made.id, made.unsure); onClose(); } else setBusy(false);
  };
  return (
    <Dialog title={old ? `${name}의 출처 고치기` : `${name}의 출처`} width={560} onClose={close} foot={<><Button look="primary" icon="check" disabled={busy || checking || !allowed || no !== null || badUrl || !info.received} onClick={save}>{old ? '저장' : `${name} 넣기`}</Button><Button onClick={close}>{busy && !old ? '올리기 취소' : '취소'}</Button>{busy && <><Spinner told /><span className={ui.s}>{old ? '저장하는 중' : '파일을 읽고 크기를 재는 중'}</span></>}</>}>
      {file && <p className={ui.s}>{file.name.normalize('NFC')}</p>}
      {failed && <div style={{margin: '10px 0'}}><Notice tone="bad" icon="warn" title={failed.message}>{failed.next}</Notice></div>}
      {again && <div style={{margin: '10px 0'}}><Notice title="전에 올린 파일입니다">그때 적은 출처를 채웠습니다. 고치면 그 내용이 바뀝니다.</Notice></div>}
      <fieldset disabled={checking || busy} className={css.plain}><div className={css.fields}>
        <label><b>제목</b><input className={ui.input} value={info.title} maxLength={LIMITS.soundText} onChange={(e) => set({title: e.target.value})} /></label>
        <label><b>이용 조건</b><select className={ui.input} value={info.license} onChange={(e) => set({license: e.target.value as LicenseId})}>{LICENSE_IDS.map((x) => <option key={x} value={x}>{LICENSES[x].name}</option>)}</select></label>
        {info.license === 'other' && <label><b>어떤 조건인가요?</b><input className={ui.input} value={info.terms} maxLength={LIMITS.soundText} placeholder="예: 작곡가에게 메일로 허락받음" onChange={(e) => set({terms: e.target.value})} /></label>}
        {terms.no && <Notice tone="ask" icon="warn" title="이 조건의 음원은 넣을 수 없습니다">{terms.no}</Notice>}
        <label><b>만든 사람 {!terms.credit && <span className={ui.s}>선택</span>}</b><input className={ui.input} value={info.author} maxLength={LIMITS.soundText} placeholder="예: 가수나 작곡가 이름" onChange={(e) => set({author: e.target.value})} /></label>
        <label><b>받은 곳의 주소 {!terms.credit && <span className={ui.s}>선택</span>}</b><input className={ui.input} type="url" value={info.page_url ?? ''} maxLength={2000} placeholder="https://" aria-invalid={badUrl} onChange={(e) => set({page_url: e.target.value || null})} />{badUrl && <small>http로 시작하는 주소를 적어 주세요</small>}</label>
        {kind === 'music' && <div><b style={{display: 'block', marginBottom: 6}}>AI로 만든 음악인가요?</b><Segmented wide label="AI로 만든 음악인가요?" value={info.ai} options={[{value: 'unknown', text: '모름'}, {value: 'no', text: '아니요'}, {value: 'yes', text: '예'}]} onChange={(ai) => set({ai})} />{info.ai !== 'no' && <small>유튜브는 AI로 만든 음악도 올릴 때 표시하라고 합니다. 완성 화면에서 다시 알려 드립니다.</small>}</div>}
      </div>
      <details className={css.more} open={saved !== undefined && saved !== null}>
        <summary>분쟁에 대비해 적어 두기</summary>
        <div className={css.fields}>
          <label><b>받은 날</b><input className={ui.input} type="date" value={info.received} max={today()} onChange={(e) => set({received: e.target.value})} /></label>
          {kind === 'music' && <label><b>유튜브 저작권 확인(Content ID)</b><select className={ui.input} value={info.content_id} onChange={(e) => set({content_id: e.target.value as SoundInfo['content_id']})}>{Object.entries(CONTENT_ID).map(([x, text]) => <option key={x} value={x}>{text}</option>)}</select>{info.content_id === 'yes' && <small>허락받고 써도 올린 뒤 저작권 알림이 올 수 있습니다. Pixabay에서는 방패 표시가 없는 곡을 권합니다.</small>}</label>}
          <label><b>이용 허락을 보여 주는 파일 <span className={ui.s}>선택</span></b><input type="file" accept={PROOF} onChange={(e) => setProof(e.target.files?.[0] ?? null)} /><small>{saved?.proof ? '넣어 둔 파일이 있습니다. 새로 고르면 바뀝니다. ' : ''}PDF, 사진, TXT. {LIMITS.proofSize}MB까지</small></label>
        </div>
      </details></fieldset>
      <label className={css.checkbox}><input type="checkbox" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} /><span>직접 만들었거나 사용 허락을 받았습니다<small>완성 화면의 출처에 함께 적힙니다</small></span></label>
      {no && !terms.no && allowed && <p className={ui.s}>{no.message}. {no.next}</p>}
    </Dialog>
  );
}

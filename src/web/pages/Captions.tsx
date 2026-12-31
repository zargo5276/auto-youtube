import {useState} from 'react';
import {useLocation} from 'wouter';
import type {FilmProps} from '../../video/Film.tsx';
import {FPS} from '../../video/input.ts';
import {letters} from '../../ai/checks.ts';
import {readAgain, type Row} from '../board.tsx';
import {part, useDraft} from '../parts.tsx';
import {useCurrent, type Scene} from '../project.tsx';
import {Button, clock, cx, Icon, Segmented, ui} from '../ui.tsx';
import css from './Edit.module.css';

/** 자막의 글과 나누는 자리. breaks는 나눈 자막 저마다의 줄 바꿈 자리다 */
export function Captions({row, scene, now}: {row: Row; scene: Scene; now: FilmProps['timeline']['scenes'][number]}) {
  const t = useCurrent(), [, open] = useLocation(), [both, setBoth] = useState(false), [way, setWay] = useState<'split' | 'line'>('split'), {caption} = scene, said = row.text.trim(), text = (caption.text ?? said).trim(), plain = {split: null, breaks: [null, null] as [null, null]};
  const stale = t.data.view.lines.find((l) => l.id === row.line_id)?.voice === 'stale';
  const save = (next: string) => {
    const to = next.trim();
    if (!to) return Promise.resolve(true);
    return t.editScenes([both ? {id: row.id, ...(to !== said && {text: to}), caption: {text: null, ...plain}} : {id: row.id, caption: {text: to === said ? null : to, ...plain}}]);
  };
  const {text: draft, change, flush} = useDraft(text, save);
  const first = caption.split ? text.slice(0, caption.split) : text, parts = caption.split ? [first.trim(), text.slice(caption.split).trim()] : [text];
  /** 낱말 사이의 자리. 그 앞의 글자 수로 적는다 */
  const gaps = [...text.matchAll(/\s+/g)].map((m) => m.index);
  const press = (at: number) => {
    if (way === 'split') return t.editScenes([{id: row.id, caption: {...caption, split: caption.split === at ? null : at, breaks: [null, null]}}]);
    const second = Boolean(caption.split && at > caption.split), n = second ? 1 : 0, from = second ? caption.split! + (/^\s*/.exec(text.slice(caption.split!))?.[0].length ?? 0) : 0, place = at - from, breaks: [number | null, number | null] = [...caption.breaks];
    breaks[n] = breaks[n] === place ? null : place;
    return t.editScenes([{id: row.id, caption: {...caption, breaks}}]);
  };
  const lineAt = parts.flatMap((_, n) => { const b = caption.breaks[n]; if (!b) return []; return [n ? caption.split! + (/^\s*/.exec(text.slice(caption.split!))?.[0].length ?? 0) + b : b]; });
  const from = now.said.from / FPS, seconds = now.said.frames / FPS, second = from + (seconds * letters(parts[0]!)) / Math.max(1, letters(text));
  return (
    <>
      <label><b className={ui.label}>자막</b><textarea className={ui.input} rows={2} aria-label="자막 내용" value={draft} maxLength={400} onChange={(e) => change(e.target.value.replace(/\n/g, ' '))} onBlur={flush} /></label>
      <div style={{marginTop: 8}}><Segmented wide label="바꿀 것" value={both ? 'both' : 'caption'} options={[{value: 'caption', text: '자막만 바꾸기'}, {value: 'both', text: '음성도 다시 만들기'}]} onChange={async (v) => { await flush(); setBoth(v === 'both'); }} /></div>
      <p className={ui.s} style={{marginTop: 6}}>{both ? stale ? '대본도 바뀌었습니다. 음성은 아직 고치기 전 대사로 읽습니다.' : '대본도 함께 바뀝니다. 수정한 뒤 음성 다시 만들기를 누르면 음성을 만듭니다. 이 PC에서 만들어 비용이 없습니다.' : caption.text ? `음성은 “${said}”로 그대로 읽습니다.` : '화면에 보이는 글만 바뀌고 음성은 그대로입니다.'}</p>
      {both && stale && <div style={{marginTop: 8}}><Button size="small" look="primary" icon="mic" disabled={t.busy !== null || t.running !== null} onClick={async () => { await flush(); await readAgain(t, [row.line_id]); }}>음성 다시 만들기</Button></div>}
      <div className={part.box}>
        <h3 className={ui.label}>나누기와 줄 바꾸기</h3>
        <Segmented wide label="나누는 방법" value={way} options={[{value: 'split', text: '자막 나누기'}, {value: 'line', text: '줄 바꾸기'}]} onChange={setWay} />
        <p className={ui.s} style={{margin: '8px 0'}}>낱말 사이를 누르면 그 자리에서 {way === 'split' ? '자막이 두 개로 나뉩니다' : '다음 줄로 넘어갑니다'}.</p>
        <div className={css.words}>{text.split(/\s+/).map((word, i) => { const at = gaps[i], cut = at !== undefined && caption.split === at, line = at !== undefined && lineAt.includes(at); return <span key={i} style={{display: 'contents'}}><span>{word}</span>{at !== undefined && <button type="button" className={cx(cut && css.cut, line && css.turn)} aria-pressed={way === 'split' ? cut : line} aria-label={`“${word}” 뒤에서 ${way === 'split' ? '자막 나누기' : '줄 바꾸기'}`} disabled={way === 'line' && cut} onClick={() => press(at)}>{cut ? <Icon name="cut" /> : line && '↵'}</button>}</span>; })}</div>
        {parts.length > 1 && <ol className={css.parts}><li>{clock(from)} <b>{parts[0]}</b></li><li>{clock(second)} <b>{parts[1]}</b></li></ol>}
        <div className={part.row} style={{marginTop: 10, gap: 6}}>
          <Button size="small" icon="link" disabled={!caption.split} onClick={() => t.editScenes([{id: row.id, caption: {...caption, split: 0, breaks: [null, null]}}])}>자막 합치기</Button>
          <Button size="small" icon="undo" disabled={caption.text === null && caption.split === null && !caption.breaks.some(Boolean)} onClick={() => t.editScenes([{id: row.id, caption: {text: null, ...plain}}])}>자동으로 되돌리기</Button>
        </div>
      </div>
      <div className={part.box}><p className={ui.s}>두 줄을 넘거나 4.5초보다 긴 자막은 자동으로 나눕니다. 글꼴과 크기는 영상 템플릿에서 바꿉니다. 바꾼 템플릿은 새 영상부터 적용됩니다.</p><div style={{marginTop: 8}}><Button size="small" icon="frame" onClick={() => open('/template')}>영상 템플릿 열기</Button></div></div>
    </>
  );
}

import type {PlayerRef} from '@remotion/player';
import {useRef, useState} from 'react';
import type {Template as Values} from '../../schema.ts';
import {LAYOUTS, ratioOf, SAFE} from '../../video/template.ts';
import {act, client, server, uploadLogo, useTemplate} from '../api.ts';
import {Sample, SAMPLE_AT, SamplePlayer} from '../film.tsx';
import {HomeFrame} from '../frame.tsx';
import {part} from '../parts.tsx';
import {Button, cx, Segmented, toast, ui} from '../ui.tsx';
import css from './Template.module.css';

const LOGO = [{value: 'image', text: '이미지'}, {value: 'text', text: '텍스트'}] as const;
const CORNERS = [{value: 'tl', text: '왼쪽 위'}, {value: 'tr', text: '오른쪽 위'}, {value: 'bl', text: '왼쪽 아래'}, {value: 'br', text: '오른쪽 아래'}] as const;
const TRANSITIONS = [{value: 'cut', text: '컷'}, {value: 'dis', text: '디졸브'}, {value: 'fade', text: '검은 화면'}] as const;
const USUAL = {cut: 0.5, dis: 0.5, fade: 0.8} as const;
/** 저장하지 않고 다른 화면에 다녀와도 고치던 값이 남는다 */
let unsaved: Values | null = null;

export function Template() {
  const {data} = useTemplate(), [draft, setDraft] = useState(unsaved), [safe, setSafe] = useState(false), [sending, setSending] = useState(false);
  const wide = useRef<PlayerRef>(null), tall = useRef<PlayerRef>(null), file = useRef<HTMLInputElement>(null), t = draft ?? data;
  if (!t) return <HomeFrame title="영상 템플릿">{null}</HomeFrame>;
  /** frame을 주면 바뀐 것이 보이는 때로 옮긴다 */
  const change = (patch: Partial<Values>, frame?: number) => {
    setDraft(unsaved = {...t, ...patch});
    if (frame !== undefined) for (const p of [wide, tall]) p.current?.seekTo(frame);
  };
  const logo = (patch: Partial<Values['logo']>) => change({logo: {...t.logo, ...patch}});
  const save = async () => {
    // 이미지를 올리지 않았거나 글을 비웠으면 로고가 없는 것이다
    const kind = t.logo.kind === 'image' && !t.logo.file ? 'none' : t.logo.kind === 'text' && !t.logo.text.trim() ? 'none' : t.logo.kind;
    const saved = await act(server.template.$put({json: {...t, logo: {...t.logo, kind}}}));
    if (!saved) return;
    client.setQueryData(['template'], saved.template);
    setDraft(unsaved = null);
    toast('영상 템플릿을 저장했습니다. 새 영상부터 적용됩니다');
  };
  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    setSending(true);
    const name = await uploadLogo(picked);
    setSending(false);
    if (name) logo({kind: 'image', file: name});
  };
  const image = t.logo.kind === 'image', slide = (label: string, value: number, [min, max, step]: [number, number, number], shown: string, onChange: (n: number) => void) => (
    <label className={css.row}><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} /><b>{shown}</b></label>
  );
  const toggle = (label: string, on: boolean, onChange: (on: boolean) => void) => <label className={css.toggle}><span>{label}</span><input type="checkbox" className={part.switch} checked={on} onChange={(e) => onChange(e.target.checked)} /></label>;
  const {left, top, right, bottom} = SAFE.portrait;
  return (
    <HomeFrame title="영상 템플릿" action={<Button look="primary" icon="check" onClick={save}>템플릿 저장</Button>}>
      <div className={css.page}>
        <aside className={cx(part.pane, part.left)}>
          <div className={part.head}><h2>화면 배치</h2></div>
          <div className={part.scroll} style={{padding: 10}} role="radiogroup" aria-label="화면 배치">
            {(Object.keys(LAYOUTS) as Values['layout'][]).map((layout) => (
              <button key={layout} type="button" role="radio" aria-checked={t.layout === layout} className={css.layout} onClick={() => change({layout})}>
                <Sample template={{...t, layout}} picture="suit" caption="그런데 우주복 주머니에 샌드위치를 하나 더 챙겼죠." className={css.still} />
                <b>{LAYOUTS[layout].name}</b>{layout === 'full' && <> <span className={cx(ui.tag, ui.tagGood)}>기본</span></>}<br /><span className={ui.s}>{LAYOUTS[layout].about}</span>
              </button>
            ))}
          </div>
        </aside>
        <section className={css.stage} aria-label="미리보기">
          <div className={css.bar}><b>{LAYOUTS[t.layout].name}</b><span>모든 영상에 똑같이 쓰는 로고, 자막, 색, 배치입니다</span><i /><label><span>쇼츠에서 가려지는 영역</span><input type="checkbox" className={part.switch} checked={safe} onChange={(e) => setSafe(e.target.checked)} /></label></div>
          <div className={css.both}>
            <div data-film className={css.wide}><SamplePlayer template={t} orientation="landscape" player={wide} /></div>
            <div data-film className={css.phone}><SamplePlayer template={t} orientation="portrait" player={tall} />{safe && <svg viewBox="0 0 1080 1920" className={css.hidden} aria-label="쇼츠의 버튼과 설명에 가려지는 영역"><path fillRule="evenodd" d={`M0 0H1080V1920H0ZM${left} ${top}V${bottom}H${right}V${top}Z`} /></svg>}</div>
          </div>
        </section>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>세부 설정</h2></div>
          <div className={part.scroll}>
            <h3 className={ui.label}>로고</h3>
            <Segmented wide label="로고 종류" value={image ? 'image' : 'text'} options={LOGO} onChange={(kind) => logo({kind})} />
            {image ? (
              <>
                <div className={css.logo}>{t.logo.file
                  ? <><img src={`/api/template/logo/${t.logo.file}`} alt="지금 로고" style={{aspectRatio: ratioOf(t.logo.file)}} /><span className={ui.s}>배경이 투명한 PNG를 권장합니다</span></>
                  : <span className={ui.s}>아직 올린 로고가 없습니다.<br />배경이 투명한 PNG를 권장합니다</span>}</div>
                <div style={{margin: '8px 0 10px'}}><Button icon="up" size="small" disabled={sending} onClick={() => file.current?.click()}>로고 이미지 업로드</Button><input ref={file} type="file" accept="image/png,image/jpeg" hidden aria-label="로고 이미지 파일" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></div>
                <div className={css.row}><span>위치</span><Segmented square label="로고 위치" value={t.logo.corner} options={CORNERS} onChange={(corner) => logo({corner})} /></div>
                {slide('크기', t.logo.width, [4, 12, 1], `${t.logo.width}%`, (width) => logo({width}))}
                {slide('투명도', t.logo.opacity, [30, 100, 10], `${t.logo.opacity}%`, (opacity) => logo({opacity}))}
              </>
            ) : <label className={css.text}><b className={ui.label}>로고 텍스트</b><input className={ui.input} value={t.logo.text} maxLength={12} placeholder="비워 두면 넣지 않습니다" onChange={(e) => logo({kind: 'text', text: e.target.value})} /></label>}
            <div className={part.box}>
              <h3 className={ui.label}>자막</h3>
              {slide('글자 크기', Math.round(t.caption_size * 100), [85, 115, 5], `${Math.round(t.caption_size * 100)}%`, (n) => change({caption_size: n / 100}))}
            </div>
            <div className={part.box}>
              <h3 className={ui.label}>화면</h3>
              {slide('움직임 세기', t.motion * 100, [0, 200, 50], `${t.motion * 100}%`, (n) => change({motion: n / 100}, 0))}
              <div className={css.row}><span>기본 전환</span><Segmented wide label="기본 전환" value={t.transition.kind} options={TRANSITIONS} onChange={(kind) => change({transition: {kind, seconds: USUAL[kind]}}, SAMPLE_AT[1]! - 20)} /></div>
              {toggle('색감 통일', t.grade, (grade) => change({grade}))}
              {toggle('필름 질감', t.grain, (grain) => change({grain}))}
            </div>
            <div className={part.box}>{toggle('화면에 출처 표시', t.credit, (credit) => change({credit}))}</div>
          </div>
          <div className={cx(part.foot, ui.s)}>저장하면 새 영상부터 적용됩니다</div>
        </aside>
      </div>
    </HomeFrame>
  );
}

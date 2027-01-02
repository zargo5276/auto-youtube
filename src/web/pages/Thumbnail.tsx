import {useEffect, useRef, useState} from 'react';
import type {Project} from '../../schema.ts';
import {aimOf, cropOf, LAYOUT_NAMES, phoneSize, photosOf, placesOf, plansOf, SIZE, spotsOf, THUMB, type Center, type Fitted, type Layout, type Plan} from '../../thumbnail.ts';
import {part, SOURCES} from '../parts.tsx';
import {Loop} from '../picture.tsx';
import {useCurrent} from '../project.tsx';
import {fileOf, fontFor, nameOf, paint, pictureOf} from '../thumbnail.ts';
import {alarm, Button, clock, cx, Notice, Segmented, toast, ui} from '../ui.tsx';
import css from './Thumbnail.module.css';

type Saved = NonNullable<Project['thumbnail']>;
type Item = ReturnType<typeof photosOf>['photos'][number];

/** 썸네일: 영상에 쓴 사진에 짧은 제목을 얹은 안 셋. 고른 안의 글, 사진, 글자 자리를 고쳐 파일로 받는다. 그리는 일은 이 브라우저가 한다 */
export function Thumbnail({seconds}: {seconds: number}) {
  const t = useCurrent(), {data, project} = t, side = project.format, {photos, held} = photosOf(data.film_credits, data.media.media), saved = project.thumbnail, centers = new Map<string, Center>(data.scenes.scenes.flatMap((s) => (s.pick && s.focus ? [[s.pick, s.focus] as const] : [])));
  const plans = plansOf(saved, {title: project.title, titles: data.script.titles.map((x) => x.text), photos, side, centers}), layout = saved?.layout ?? 'full', plan = plans.find((p) => p.layout === layout)!, photo = photos.find((m) => m.id === plan.media) ?? null;
  const [fitted, setFitted] = useState<Fitted | null>(null), [making, setMaking] = useState(false), srcOf = (m: Item) => `/api/media/${t.id}/asset/${m.id}`, draw = (p: Plan) => ({plan: p, side, photo: photos.find((m) => m.id === p.media) ?? null, srcOf});
  if (!photos.length) return <Notice icon="photo" title="썸네일에 쓸 사진이 없습니다">{held ? `이 영상의 사진 ${held}장은 잘라 내거나 글을 얹는 데 조건이 있어 쓰지 않습니다.` : '썸네일은 이 영상에 쓴 사진으로 만듭니다. 이 영상은 영상 클립, 지도, 글로만 되어 있습니다.'} 장면의 자료를 사진으로 바꾸고 영상을 다시 만들면 여기에 나옵니다.</Notice>;

  const save = (change: Partial<Saved>, wait = 0) => t.change({thumbnail: {...(saved ?? {layout, text: null, looks: {}}), ...change}}, wait);
  /** 고른 배치의 사진, 자리, 보이는 부분만 바꾼다 */
  const set = (change: Partial<Pick<Plan, 'media' | 'spot' | 'focus'>>, wait = 0) => save({looks: {...saved?.looks, [layout]: {media: plan.media, spot: plan.spot, focus: plan.focus, ...change}}}, wait);
  const crop = photo && cropOf({width: photo.width ?? SIZE[side].w, height: photo.height ?? SIZE[side].h}, placesOf(layout, plan.spot, side).photo, plan.focus, plan.center, aimOf(layout, plan.spot)), {w, h} = SIZE[side], small = fitted !== null && plan.text.trim() !== '' && phoneSize(fitted.size, side) < THUMB.read;
  const credit = photo && data.film_credits.find((c) => c.id === photo.id);
  const download = async (want: 'png' | 'jpg') => {
    setMaking(true);
    try {
      const canvas = document.createElement('canvas');
      await fontFor(plan.text);
      paint(canvas, plan, side, photo && {img: await pictureOf(srcOf(photo)), of: photo});
      const {blob, type} = await fileOf(canvas, want), url = URL.createObjectURL(blob), a = Object.assign(document.createElement('a'), {href: url, download: nameOf(project.title, type)});
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast(type === want ? `썸네일을 다운로드했습니다. ${w}×${h}, ${Math.max(1, Math.round(blob.size / 1000)).toLocaleString('ko')}KB` : 'PNG가 2MB를 넘어 JPG로 다운로드했습니다');
    } catch { alarm('썸네일을 만들지 못했습니다. 사진을 바꾸거나 잠시 뒤에 다시 시도해 주세요'); }
    setMaking(false);
  };
  return (
    <div className={css.thumbs} data-side={side}>
      <div className={css.sheet} data-sheet="">
        <div className={css.big}><Picture {...draw(plan)} label={`썸네일 미리보기: ${plan.text.replace(/\n/g, ' ')}`} onFit={setFitted} /></div>
        <div className={css.proofs} role="group" aria-label="썸네일 안">
          {plans.map((p, i) => <button key={p.layout} type="button" aria-pressed={p.layout === layout} onClick={() => save({layout: p.layout as Layout})}><span><Picture {...draw(p)} scale={side === 'long' ? 0.5 : 0.4} />{p.layout === layout && <Loop seed={i} tall={side === 'short'} />}</span>{LAYOUT_NAMES[p.layout]}</button>)}
        </div>
        <div className={css.phone}><h3>휴대폰에서 보이는 크기</h3><div className={css.seen}><Picture {...draw(plan)} scale={(THUMB.phone * 3) / w} /><i>{clock(seconds)}</i></div></div>
      </div>
      <div className={css.edit}>
        <div>
          <label className={part.field} style={{marginTop: 0}}><b><span className={part.row}>썸네일 제목<span className={ui.gap} /><span className={ui.s}>{plan.text.length} / {THUMB.most}자</span></span></b><textarea className={ui.input} rows={2} value={plan.text} maxLength={THUMB.most} placeholder="짧은 제목" onChange={(e) => save({text: e.target.value}, 600)} /></label>
          <p className={cx(ui.s, small && css.small)} role={small ? 'status' : undefined}>{small ? '휴대폰에서는 글자가 작아 읽기 어렵습니다. 낱말을 줄이거나 줄을 나눠 주세요.' : '줄을 나누고 싶은 곳에서 Enter를 누르세요.'}</p>
          <div className={css.line}><b>글자 자리</b><Segmented label="글자 자리" value={plan.spot} options={spotsOf(layout, side)} onChange={(spot) => set({spot})} /></div>
          {crop?.axis && <label className={css.line}><b>사진에서 보일 부분</b><input type="range" min={0} max={100} value={Math.round(crop.focus)} aria-valuetext={`${crop.axis === 'y' ? '위' : '왼쪽'}에서 ${Math.round(crop.focus)}%`} onChange={(e) => set({focus: Number(e.target.value)}, 400)} /></label>}
          <div className={css.photos} role="group" aria-label="썸네일의 사진">{photos.map((m, i) => <button key={m.id} type="button" aria-pressed={m.id === plan.media} aria-label={`사진 ${i + 1}: ${m.title}`} title={m.title} onClick={() => m.id !== plan.media && set({media: m.id, focus: null})}><img src={m.thumb ? `/api/media/${t.id}/thumb/${m.id}` : srcOf(m)} alt="" loading="lazy" style={centers.has(m.id) ? {objectPosition: centers.get(m.id)!.map((x) => `${x * 100}%`).join(' ')} : undefined} />{m.id === plan.media && <Loop seed={i} />}</button>)}</div>
          {held > 0 && <p className={ui.s}>잘라 내거나 글을 얹는 데 조건이 있는 사진 {held}장은 뺐습니다.</p>}
          {photo && credit && <p className={ui.s}>고른 사진: {photo.title} ({SOURCES[photo.source]}). 설명에 붙는 출처에 이미 들어 있습니다.</p>}
        </div>
        <div>
          <div className={css.get}>
            <Button look="primary" icon="down" disabled={making} onClick={() => download('jpg')}>JPG 다운로드</Button>
            <Button icon="down" disabled={making} onClick={() => download('png')}>PNG 다운로드</Button>
            <Button look="ghost" icon="undo" disabled={saved === null} onClick={() => t.change({thumbnail: null}, 0)}>처음 내용으로</Button>
          </div>
          <p className={ui.s}>{w}×{h}, 2MB 이하입니다. 직접 만든 썸네일을 올리려면 <a href="https://support.google.com/youtube/answer/72431?hl=ko" target="_blank" rel="noreferrer">유튜브 계정 확인</a>이 필요합니다.</p>
        </div>
      </div>
      <p className={css.care}>사진 속 사람이 하지 않은 말이나 일을 제목으로 쓰지 마세요. 그 사람의 권리나 자료의 이용 조건에 어긋날 수 있습니다.</p>
    </div>
  );
}

/** 안 하나를 그린 그림. 사진이나 글꼴을 받는 동안에는 앞의 그림을 그대로 둔다 */
function Picture({plan, side, photo, srcOf, scale = 1, label, onFit}: {plan: Plan; side: Project['format']; photo: Item | null; srcOf: (m: Item) => string; scale?: number; label?: string; onFit?: (f: Fitted) => void}) {
  const ref = useRef<HTMLCanvasElement>(null), [lost, setLost] = useState(false), key = JSON.stringify(plan), src = photo && srcOf(photo);
  useEffect(() => {
    let on = true;
    (async () => {
      const [img] = await Promise.all([src ? pictureOf(src).catch(() => null) : null, fontFor(plan.text)]);
      if (!on || !ref.current) return;
      setLost(src !== null && img === null);
      // onFit?.(paint(…))로 줄이면 onFit이 없을 때 그리지도 않는다
      const fitted = paint(ref.current, plan, side, img && photo ? {img, of: photo} : null, scale);
      onFit?.(fitted);
      ref.current.dataset.ready = key;
    })();
    return () => { on = false; };
  }, [key, side, src, scale]);
  return <>{label && lost && <p className={css.lost} role="status">사진을 열지 못했습니다. 다른 사진을 골라 주세요.</p>}<canvas ref={ref} width={SIZE[side].w * scale} height={SIZE[side].h * scale} {...(label ? {role: 'img', 'aria-label': label} : {'aria-hidden': true})} /></>;
}

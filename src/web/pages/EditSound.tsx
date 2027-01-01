import {useEffect, useRef, useState} from 'react';
import {LIMITS} from '../../look.ts';
import type {Effect, Song, Sound} from '../../schema.ts';
import {BELOW, EFFECT_BELOW, EFFECT_IDS, effectName, effectSay, licenseText, placeSongs, putSong, REST, sameSpot, songIn} from '../../sound.ts';
import {FPS} from '../../video/input.ts';
import {hintsOf, isCrowded, restsOf, spotsOf, timeOf} from '../../video/sound.ts';
import type {ProjectData} from '../api.ts';
import {SoundDialog} from '../sound.tsx';
import {Button, clock, cx, Icon, IconButton, Notice, Segmented, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {Line, Range, Section, Toggle, ToWhole, Warn, type Editing} from './editing.tsx';

/** 소리: 배경 음악과 효과음. 값은 음악마다, 켜고 끄는 것은 구간마다, 효과음은 장면마다 저장한다 */

const PAGE = 'https://www.youtube.com/audiolibrary';
type Added = {kind: Sound['kind']; file?: File; /** 고칠 음원 */ old?: Sound};
export type Adding = Added & {/** 창을 열 때 고른 장면과 그 순서 */ scene: string; n: number};
type Row = Pick<Effect, 'scene' | 'at'> & {row: Partial<Pick<Effect, 'sound' | 'below'>> | null};
const AT = {start: '장면이 시작할 때', reveal: '나타날 때'} as const;

/** 영상에 있는 구간. 이름과 차례는 대본을 따른다 */
const sectionsOf = ({t: {data: {script}}}: Editing) => script.sections.filter((s) => script.lines.some((l) => l.section_id === s.id));
/** 음악이 나오게 할 구간을 바꾼다. 다른 창에서 바꾼 것이 있으면 그 위에 얹는다 */
const place = (e: Editing, put: Record<string, string | null>) => e.setSound((now) => ({music: placeSongs(now.edit.music, sectionsOf(e).map((s) => s.id), put)}));
/** 이 음악이 나오는 구간이 있는가 */
const isHeard = (e: Editing, music: Song[], id: string) => sectionsOf(e).some((s) => songIn(music, s.id)?.id === id);
/** 음악이 없는 구간 모두에 넣는다. 빈 구간이 없으면 구간 없이 들어간다 */
const fill = (e: Editing, id: string) => { const ids = sectionsOf(e).map((s) => s.id); return e.setSound(({edit: {music}}) => ({music: putSong(music, ids, id, ids.filter((s) => songIn(music, s) === null))})); };

/** 넣고 나서 알린다. 나올 구간이 없으면 구간을 고르는 칸으로 이끈다 */
async function putSongIn(e: Editing, id: string, onPlace: (id: string) => void, more = '') {
  if (!(await fill(e, id))) return;
  if (isHeard(e, (e.t.now() as ProjectData).edit.music, id)) return toast(`음악을 넣었습니다${more}`);
  onPlace(id);
  toast(`아직 나오는 구간이 없습니다. 음악이 나올 구간을 골라 주세요${more}`);
}

/** 넣어 본 소리를 앞뒤와 함께 들려준다. 멈추면 화면에만 넣어 둔 것을 거둔다. fixed면 듣는 동안 고른 장면을 바꾸지 않는다 */
function useListen(e: Editing, fixed = false) {
  const {control} = e, [now, setNow] = useState<string | null>(null), began = useRef(false), latest = useRef(e);
  latest.current = e;
  useEffect(() => { if (control.playing) began.current = true; else if (began.current) { began.current = false; setNow(null); const {show, keep, open, at} = latest.current; show(null); if (keep.current) open(at); } }, [control.playing]);
  useEffect(() => () => { latest.current.show(null); latest.current.keep.current = null; }, []);
  const listen = (x: Row, time: number) => {
    control.pause(); began.current = false; setNow(`${x.scene}-${x.at}`); e.show({effects: [x]});
    // 새 소리를 읽을 틈을 두고 조금 앞에서 시작한다
    window.setTimeout(() => { const from = Math.max(0, time - 1.2), to = time + 1.6; if (fixed) latest.current.keep.current = {from, to}; latest.current.control.play(from, to); }, 80);
  };
  return {now, listen};
}

/** 음원을 넣거나 출처를 고치는 창. 재생하면 새로 그려지는 판의 바깥에 둔다 */
export function SoundAdding({e, adding: {kind, file, old, scene, n}, onPlace, onClose}: {e: Editing; adding: Adding; onPlace: (id: string) => void; onClose: () => void}) {
  const added = async (id: string, unsure: boolean) => {
    if (old) return;
    const more = unsure ? '. 파일의 길이를 확인할 수 없으니 끝까지 나오는지 들어 보세요' : '';
    if (kind === 'music') await putSongIn(e, id, onPlace, more);
    else if (await e.setSound({effects: [{scene, at: 'start', row: {sound: id, below: EFFECT_BELOW}}]})) toast(`${n}번 장면에 효과음을 넣었습니다${more}`);
  };
  return <SoundDialog {...{kind, file, old}} onClose={onClose} onDone={added} />;
}

type Panel = {e: Editing; onAdd: (a: Added) => void; /** 방금 넣었는데 나오는 구간이 없는 음악 */ placing: string | null; onPlace: (id: string) => void; onPlaced: () => void};
export function SoundPanel({e, onAdd, ...more}: Panel) {
  const {lost_sounds: lost, edit, sounds_broken: broken} = e.t.data;
  /** 파일이 없어진 소리를 영상에서 뺀다 */
  const drop = () => e.setSound({music: edit.music.filter((m) => lost.includes(m.id)).map((m) => ({id: m.id, row: null})), effects: edit.effects.filter((x) => lost.includes(x.sound)).map((x) => ({scene: x.scene, at: x.at, row: null}))});
  return (
    <>
      {lost.length > 0 && <div style={{marginBottom: 18}}><Warn><b>파일을 찾을 수 없는 소리가 {lost.length}개 있습니다</b><span className={css.small}>{broken ? '소리 목록(sounds.json)이 깨져 읽을 수 없습니다. 이대로는 영상을 만들 수 없으니, 영상에서 뺀 뒤 파일을 새로 넣어 주세요.' : '이대로는 영상을 만들 수 없습니다. 같은 파일을 다시 넣거나 영상에서 빼 주세요.'}</span><span className={css.buttons}><Button size="small" disabled={e.off} onClick={drop}>영상에서 빼기</Button></span></Warn></div>}
      {e.one ? <One e={e} onAdd={onAdd} /> : <Whole {...{e, onAdd}} {...more} />}
    </>
  );
}

/* ───────── 영상 전체 ───────── */

const FILES = 'audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/ogg,.mp3,.m4a,.aac,.wav,.ogg';
function Pick({name, off, small, onFile}: {name: string; off: boolean; small?: boolean; onFile: (file: File) => void}) {
  const ref = useRef<HTMLInputElement>(null);
  return <><Button size={small ? 'small' : undefined} icon={small ? 'plus' : 'up'} disabled={off} onClick={() => ref.current?.click()}>{name}</Button><input ref={ref} type="file" hidden accept={FILES} aria-label={name} onChange={(x) => { const f = x.target.files?.[0]; x.target.value = ''; if (f) onFile(f); }} /></>;
}

function Whole({e, onAdd, placing, onPlace, onPlaced}: Panel) {
  const {t: {data}} = e, {edit: {music}, sounds} = data, all = sounds.filter((s) => s.kind === 'music'), spare = all.filter((s) => !music.some((m) => m.id === s.id)), [chosen, setChosen] = useState<string | null>(null), song = music.find((m) => m.id === chosen) ?? music[0], [over, setOver] = useState(false), file = (f: File) => onAdd({kind: 'music', file: f}), places = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!placing) return; places.current?.scrollIntoView({block: 'center'}); places.current?.querySelector<HTMLElement>('select, input')?.focus(); onPlaced(); }, [placing]);
  return (
    <>
      <Section title="배경 음악">
        {music.map((m) => { const s = sounds.find((x) => x.id === m.id); return s && <SoundCard key={m.id} {...{e, s}} warn note={isHeard(e, music, m.id) ? undefined : '나오는 구간 없음'} on={music.length > 1 && m === song} onPick={music.length > 1 ? () => setChosen(m.id) : undefined} onEdit={() => onAdd({kind: 'music', old: s})} out={<IconButton icon="trash" label={`음악 빼기: ${s.title}`} disabled={e.off} onClick={async () => { await e.setSound({music: [{id: m.id, row: null}]}); toast('음악을 뺐습니다', e.t.undo); }} />} />; })}
        {music.length > 0 ? <div className={css.buttons}><Pick small name="다른 음악 더 넣기" off={e.off} onFile={file} /></div> : (
          <>
            <div className={cx(css.drop, over && css.over)} onDragOver={(x) => { x.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(x) => { x.preventDefault(); setOver(false); const f = x.dataTransfer.files[0]; if (f && !e.off) file(f); }}>
              <Icon name="note" size={26} /><b>음악 파일을 끌어다 놓으세요</b><span className={ui.s}>MP3, M4A, AAC, WAV, OGG. {LIMITS.soundSize}MB, {LIMITS.song[1] / 60}분까지</span><Pick name="파일 선택" off={e.off} onFile={file} />
            </div>
            <Notice title="유튜브 오디오 보관함을 추천합니다">수익을 내는 영상에도 쓸 수 있는 곡이 모여 있습니다. 유튜브 스튜디오에서 다운로드한 파일을 넣어 주세요. 일부 곡은 출처를 적어야 합니다. <a href={PAGE} target="_blank" rel="noreferrer">오디오 보관함 열기</a></Notice>
          </>
        )}
        {spare.length > 0 && <div className={css.spare}><h4>올려 둔 음악</h4>{spare.map((s) => <SoundCard key={s.id} {...{e, s}} onEdit={() => onAdd({kind: 'music', old: s})} out={<><Button size="small" disabled={e.off} aria-label={`음악 넣기: ${s.title}`} onClick={() => void putSongIn(e, s.id, onPlace)}>넣기</Button><Remove {...{e, s}} /></>} />)}</div>}
      </Section>
      {song && <SongSettings key={song.id} {...{e, song}} title={music.length > 1 ? sounds.find((s) => s.id === song.id)?.title : undefined} />}
      {music.length > 0 && <div ref={places}><Section title="음악을 넣을 구간">
        {music.length === 1 ? sectionsOf(e).map((s) => <Toggle key={s.id} name={s.name} on={songIn(music, s.id) !== null} off={e.off} onChange={(on) => void place(e, {[s.id]: on ? music[0]!.id : null})} />)
          : sectionsOf(e).map((s) => <SongPick key={s.id} {...{e}} section={s.id} name={s.name} />)}
        {!e.props.sounds?.some((p) => p.kind === 'music') && <Warn>음악이 나오는 구간이 없습니다</Warn>}
      </Section></div>}
      <Rest e={e} />
      <Hints e={e} />
      <p className={ui.s}>완성한 영상은 전체 소리 크기를 한 번 더 맞춥니다. 음성과 음악의 차이는 미리보기와 같습니다.</p>
    </>
  );
}

function SoundCard({s, on, note, warn, out, onPick, onEdit, e}: {e: Editing; s: Sound; note?: string; /** 손봐야 한다는 표시인가 */ warn?: boolean; /** 지금 값을 정하고 있는 음악 */ on?: boolean; out: React.ReactNode; onPick?: () => void; onEdit: () => void}) {
  const about = `${clock(s.seconds)}, ${s.author || licenseText(s)}`, text = <><b>{s.title}</b><small>{about}</small>{note && <span className={cx(ui.tag, warn && ui.tagAsk)}>{note}</span>}</>;
  return <div className={cx(css.sound, on && css.chosen)}><Icon name="note" />{onPick ? <button type="button" aria-pressed={on} aria-label={`${s.title} 설정하기`} onClick={onPick}>{text}</button> : <span>{text}</span>}<IconButton icon="pen" label={`출처 고치기: ${s.title}`} disabled={e.off} onClick={onEdit} />{out}</div>;
}
const Remove = ({e, s}: {e: Editing; s: Sound}) => <IconButton icon="trash" label={`파일 지우기: ${s.title}`} disabled={e.off} onClick={async () => { if (await e.t.dropSound(s.id)) toast('올려 둔 파일을 지웠습니다'); }} />;
function SongPick({e, section, name}: {e: Editing; section: string; name: string}) {
  const {edit: {music}, sounds} = e.t.data;
  return <Line name={name}><select className={ui.input} aria-label={`${name}에 넣을 음악`} value={songIn(music, section)?.id ?? ''} disabled={e.off} onChange={(x) => void place(e, {[section]: x.target.value || null})}><option value="">음악 없음</option>{music.map((m) => <option key={m.id} value={m.id}>{sounds.find((s) => s.id === m.id)?.title ?? '찾을 수 없는 음악'}</option>)}</select></Line>;
}

function SongSettings({e, song, title}: {e: Editing; song: Song; title: string | undefined}) {
  // 끄는 동안의 값은 미리보기에도 들린다
  const [now, setNow] = useState<Partial<Song>>({}), v = {...song, ...now}, seconds = e.t.data.sounds.find((s) => s.id === song.id)?.seconds ?? 0, last = Math.max(0, Math.floor(seconds - LIMITS.song[0]));
  useEffect(() => setNow({}), [song]);
  const show = (row: Partial<Song>) => { setNow(row); e.show({music: [{id: song.id, row}]}); }, set = async (row: Partial<Song>) => { setNow(row); /* 저장하지 못했으면 저장된 값을 다시 보인다 */ if (!(await e.setSound({music: [{id: song.id, row}]}))) setNow({}); }, range = (key: 'below' | 'fade_in' | 'fade_out' | 'start') => ({value: v[key], onShow: (n: number) => show({[key]: n}), onSet: (n: number) => set({[key]: n})});
  return (
    <>
      <Section title="음악 크기" side={title && <span className={css.follows}>{title}</span>}>
        <Segmented wide label="음악 크기" value={v.below} options={BELOW} onChange={(below) => set({below})} />
        <details className={css.cuts} open={!BELOW.some((b) => b.value === song.below)}><summary>숫자로 조절</summary><Range name="말보다 낮게" unit="dB" min={LIMITS.below[0]} max={LIMITS.below[1]} {...range('below')} /></details>
        <Toggle name="말이 없을 때 음악 키우기" on={song.duck} off={e.off} onChange={(duck) => set({duck})} />
        <p className={ui.s}>{song.duck ? `말이 ${REST}초 넘게 없는 곳에서 음악이 커집니다. 말하는 동안의 크기는 그대로입니다.` : '말이 없는 곳에서도 말할 때와 같은 크기로 나옵니다.'}</p>
      </Section>
      <Section title="시작과 끝">
        <Range name="점점 커지기" unit="초" min={LIMITS.fade[0]} max={LIMITS.fade[1]} step={0.5} {...range('fade_in')} />
        <Range name="점점 작아지기" unit="초" min={LIMITS.fade[0]} max={LIMITS.fade[1]} step={0.5} {...range('fade_out')} />
        {last > 0 && <Range name="곡의 시작" unit="초" min={0} max={last} {...range('start')} />}
        <p className={ui.s}>음악이 구간보다 짧으면 1초씩 겹쳐 되풀이합니다.</p>
      </Section>
    </>
  );
}

/** 구간이 끝나는 문장 뒤를 늘려 쉬는 자리를 만든다. 음악은 그 구간에 나오고 “말이 없을 때 키우기”를 켰을 때만 커진다 */
function Rest({e}: {e: Editing}) {
  const {data} = e.t, {script: {lines}} = data, ends = lines.filter((l, i) => lines[i + 1] && lines[i + 1]!.section_id !== l.section_id), on = ends.length > 0 && ends.every((l) => (l.gap ?? 0) >= REST), rests = restsOf(data.view.lines), {music} = data.edit;
  const raised = rests.filter((r) => e.props.sounds?.some((p) => p.kind === 'music' && p.from < r.to * FPS && p.from + p.frames > r.from * FPS && music.find((m) => m.id === p.sound)?.duck)).length;
  // 직접 정한 간격은 함께 적어 두었다가 끌 때 되살린다
  const change = (next: boolean) => e.t.editLook({gaps: next ? ends.filter((l) => (l.gap ?? 0) < REST).map((l) => ({id: l.id, gap: REST, was: l.gap ?? undefined})) : ends.filter((l) => (l.gap ?? 0) >= REST).map((l) => ({id: l.id, gap: l.gap_was ?? null}))});
  if (!ends.length) return null;
  return (
    <Section title="쉬는 자리">
      <Toggle name={`구간 사이에서 ${REST}초 쉬기`} on={on} off={e.off} onChange={(next) => void change(next)} />
      <p className={ui.s}>{on ? `${raised ? `쉬는 자리 ${raised}곳에서 음악이 커집니다` : `쉬는 자리가 ${rests.length}곳 있습니다`}. 영상 길이는 ${clock(data.view.total)}입니다.` : `켜면 구간이 끝날 때마다 말을 ${REST}초 쉬고, 영상이 ${ends.length}곳에서 조금씩 길어집니다.${music.some((m) => m.duck) ? ' 음악은 그 자리에서 커집니다.' : ''}`}</p>
    </Section>
  );
}

/** 넣을 만한 곳. 누르기 전에는 넣지 않는다 */
function Hints({e}: {e: Editing}) {
  const {data} = e.t, {edit: {effects}, sounds} = data, given = {timeline: e.props.timeline, media: data.media, script: data.script}, hints = hintsOf(given, LIMITS.perMinute), spots = spotsOf(given), {now, listen} = useListen(e), has = (h: Pick<Effect, 'scene' | 'at'>) => effects.some((x) => sameSpot(x, h)), left = hints.filter((h) => !has(h)), times = effects.flatMap((x) => { const f = timeOf(spots, x); return f === null ? [] : [f / FPS]; });
  const other = effects.filter((x) => !hints.some((h) => sameSpot(h, x))).flatMap((x) => { const f = timeOf(spots, x), n = data.view.board.findIndex((b) => b.id === x.scene); return f === null || n < 0 ? [] : [{x, n, time: f / FPS}]; }), gone = effects.filter((x) => timeOf(spots, x) === null || !data.view.board.some((b) => b.id === x.scene)), row = (h: (typeof hints)[number]): Row => ({scene: h.scene, at: h.at, row: {sound: h.sound, below: EFFECT_BELOW}});
  return (
    <Section title="효과음 제안" side={hints.length > 1 && <Button size="small" disabled={e.off} onClick={() => void e.setSound({effects: left.length ? left.map(row) : hints.map((h) => ({scene: h.scene, at: h.at, row: null}))})}>{left.length ? '모두 넣기' : '모두 빼기'}</Button>}>
      <p className={ui.s}>{hints.length ? `넣을 만한 곳 ${hints.length}개를 찾았습니다. 저절로 넣지 않습니다.` : '넣을 만한 곳이 없습니다. 지도, 큰 숫자, 문서가 나오거나 구간이 전환과 함께 바뀌는 곳에 제안합니다.'}</p>
      {hints.map((h) => { const mine = effects.find((x) => sameSpot(x, h)), sound = mine?.sound ?? h.sound; return (
        <div key={`${h.scene}-${h.at}`} className={css.hint}>
          <button type="button" className={ui.link} title="이 장면 보기" onClick={() => e.open(h.n - 1)}>{h.when}</button><small>{clock(h.time)}, {effectSay(sounds, sound)}</small>
          <IconButton icon="sound" label={`${h.n}번 장면 효과음 듣기`} aria-pressed={now === `${h.scene}-${h.at}`} disabled={e.off} onClick={() => listen({...row(h), row: {sound, below: mine?.below ?? EFFECT_BELOW}}, h.time)} />
          <Button size="small" look={mine ? 'on' : undefined} disabled={e.off} aria-label={`${h.n}번 장면 효과음 ${mine ? '빼기' : '넣기'}`} onClick={() => void e.setSound({effects: [mine ? {scene: h.scene, at: h.at, row: null} : row(h)]})}>{mine ? '빼기' : '넣기'}</Button>
        </div>
      ); })}
      {other.length > 0 && <div className={css.spare}><h4>직접 넣은 효과음</h4>{other.map(({x, n, time}) => <div key={`${x.scene}-${x.at}`} className={css.hint}><button type="button" className={ui.link} title="이 장면 보기" onClick={() => { e.open(n); e.setOne(true); }}>{n + 1}번 장면</button><small>{clock(time)}, {effectSay(sounds, x.sound)}</small><IconButton icon="sound" label={`${n + 1}번 장면 효과음 듣기`} disabled={e.off} onClick={() => listen({scene: x.scene, at: x.at, row: {sound: x.sound, below: x.below}}, time)} /><Button size="small" disabled={e.off} aria-label={`${n + 1}번 장면 효과음 빼기`} onClick={() => void e.setSound({effects: [{scene: x.scene, at: x.at, row: null}]})}>빼기</Button></div>)}</div>}
      {gone.length > 0 && <div className={css.spare}><h4>장면이 없어져 나지 않는 효과음</h4>{gone.map((x) => <div key={`${x.scene}-${x.at}`} className={css.hint}><span>{effectName(sounds, x.sound)}</span><small>대사를 고치거나 지워 장면이 없어졌습니다</small><span /><Button size="small" disabled={e.off} aria-label={`없어진 장면의 효과음 빼기: ${effectName(sounds, x.sound)}`} onClick={() => void e.setSound({effects: [{scene: x.scene, at: x.at, row: null}]})}>빼기</Button></div>)}</div>}
      {isCrowded(times, LIMITS.perMinute) && <Warn>1분에 {LIMITS.perMinute}개가 넘는 곳이 있습니다. 효과음이 잦으면 말에 집중하기 어렵습니다.</Warn>}
    </Section>
  );
}

/* ───────── 이 장면만 ───────── */

function One({e, onAdd}: Pick<Panel, 'e' | 'onAdd'>) {
  const {t: {data}, row, at} = e, {edit: {music, effects}, sounds, script} = data, section = script.sections.find((s) => s.id === script.lines.find((l) => l.id === row.line_id)?.section_id), spots = spotsOf({timeline: e.props.timeline, media: data.media}), spot = spots.get(row.id), {now, listen} = useListen(e, true), mine = sounds.filter((s) => s.kind === 'effect'), [level, setLevel] = useState<Partial<Record<Effect['at'], number>>>({});
  useEffect(() => setLevel({}), [effects]);
  /** 이 효과음을 넣은 장면. 없어진 장면에 남아 있으면 그렇게 적는다 */
  const isGone = (id: string) => effects.some((x) => x.sound === id && !data.view.board.some((b) => b.id === x.scene)), usedAt = (id: string) => { const at = effects.filter((x) => x.sound === id).map((x) => data.view.board.findIndex((b) => b.id === x.scene)); return !at.length ? undefined : isGone(id) ? '없어진 장면에 넣음. 영상 전체에서 빼기' : `${at.map((n) => n + 1).join(', ')}번 장면에 넣음`; };
  const kinds = [...EFFECT_IDS, ...mine.map((s) => s.id)];
  return (
    <>
      <Section title={music.length && section ? `${at + 1}번 장면이 있는 구간` : '배경 음악'}>
        {!music.length ? <p className={ui.s}>아직 음악이 없습니다. <button type="button" className={ui.link} onClick={() => e.setOne(false)}>영상 전체에서 넣기</button></p> : section && <>
          <p><b>{section.name}</b></p>
          {music.length === 1 ? <Toggle name="이 구간에 음악 넣기" on={songIn(music, section.id) !== null} off={e.off} onChange={(on) => void place(e, {[section.id]: on ? music[0]!.id : null})} /> : <SongPick e={e} section={section.id} name="음악" />}
        </>}
      </Section>
      <Section title="이 장면의 효과음">
        {!e.scene || !spot ? <p className={ui.s}>대사를 바꾼 장면입니다. 자료 단계에서 먼저 장면을 다시 나눠 주세요.</p> : (['start', 'reveal'] as const).map((when) => {
          const frame = spot[when], x = effects.find((y) => sameSpot(y, {scene: row.id, at: when}));
          if (frame === null && !x) return null;
          const time = (frame ?? spot.start) / FPS, set = async (r: Row['row']) => { if (!(await e.setSound({effects: [{scene: row.id, at: when, row: r}]}))) setLevel({}); }, below = level[when] ?? x?.below ?? EFFECT_BELOW;
          return (
            <div key={when} className={css.effect}>
              <Line name={when === 'reveal' && data.media.media.find((m) => m.id === e.scene!.pick)?.kind === 'map' ? '지점이 찍힐 때' : when === 'reveal' && data.media.media.find((m) => m.id === e.scene!.pick)?.kind === 'photo' ? '표시가 그려질 때' : when === 'reveal' ? '형광 칠이 그어질 때' : AT.start}><select className={ui.input} aria-label={`${AT[when]} 나는 효과음`} value={x?.sound ?? ''} disabled={e.off} onChange={(y) => set(y.target.value ? {sound: y.target.value as Effect['sound'], below} : null)}><option value="">없음</option>{kinds.map((id) => <option key={id} value={id}>{effectName(sounds, id)}</option>)}{x && !kinds.includes(x.sound) && <option value={x.sound}>찾을 수 없는 효과음</option>}</select></Line>
              {x && <><Range name="말보다 낮게" unit="dB" min={LIMITS.effectBelow[0]} max={LIMITS.effectBelow[1]} value={below} onShow={(n) => { setLevel({...level, [when]: n}); e.show({effects: [{scene: row.id, at: when, row: {below: n}}]}); }} onSet={(n) => set({below: n})} /><div className={css.buttons}><Button size="small" icon="sound" aria-pressed={now === `${row.id}-${when}`} disabled={e.off} onClick={() => listen({scene: row.id, at: when, row: {sound: x.sound, below: x.below}}, time)}>듣기</Button></div></>}
            </div>
          );
        })}
        {e.scene && <div className={css.buttons}><Pick small name="내 효과음 넣기" off={e.off} onFile={(file) => onAdd({kind: 'effect', file})} /></div>}
        {e.scene && <p className={ui.s} style={{marginTop: 8}}>{LIMITS.effect[1]}초까지의 짧은 소리를 넣을 수 있습니다. 장면에 묶여 있어 대사를 고쳐도 제자리에서 납니다.</p>}
        {mine.length > 0 && <div className={css.spare}><h4>올려 둔 효과음</h4>{mine.map((s) => <SoundCard key={s.id} {...{e, s}} note={usedAt(s.id)} warn={isGone(s.id)} onEdit={() => onAdd({kind: 'effect', old: s})} out={!effects.some((x) => x.sound === s.id) && <Remove {...{e, s}} />} />)}</div>}
      </Section>
      <ToWhole e={e}>음악의 크기와 효과음 제안은 영상 전체에서 봅니다.</ToWhole>
    </>
  );
}

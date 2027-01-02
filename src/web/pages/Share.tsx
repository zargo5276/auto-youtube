import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {createPortal} from 'react-dom';
import {act, read, server} from '../api.ts';
import {useCurrent} from '../project.tsx';
import {useMe, SITE} from '../site.ts';
import {isTour} from '../tour.tsx';
import css from './Share.module.css';
import {alarm, Button, Dialog, Notice, toast, ui} from '../ui.tsx';

/** 보기 전용 공유를 켜고 끄는 버튼. 서버에 올린 작업실의 운영자에게만 있다 (src/server/share.ts) */
export function ShareButton({fresh, busy}: {fresh: boolean; busy: boolean}) {
  const t = useCurrent(), {me} = useMe(), client = useQueryClient(), mine = SITE && me?.owner === true && !isTour(t.id), key = ['share', t.id, t.data.film?.made ?? ''], param = {p: t.id};
  const [open, setOpen] = useState(false), [sending, setSending] = useState(false), {data: got} = useQuery({queryKey: key, queryFn: () => read(server.projects[':p'].share.$get({param})), enabled: mine}), data = got?.share;
  if (!mine || data === undefined) return null;
  const url = data && `${location.origin}/s/${data.token}`, off = sending || busy;
  const change = async (on: boolean) => {
    setSending(true);
    const done = on ? await act(server.projects[':p'].share.$put({param})) : await act(server.projects[':p'].share.$delete({param}));
    setSending(false);
    if (!done) return;
    client.setQueryData(key, {...got, share: done.share});
    toast(on ? (data ? '지금 영상으로 바꿨습니다' : '공유를 켰습니다. 주소를 복사해 보내세요') : '공유를 껐습니다. 이제 그 주소는 열리지 않습니다');
  };
  const copy = async () => { try { await navigator.clipboard.writeText(url!); toast('주소를 복사했습니다'); } catch { alarm('복사하지 못했습니다. 주소를 선택해 Ctrl+C를 눌러 주세요'); } };
  return (
    <>
      <Button icon="link" onClick={() => setOpen(true)}>{data ? (data.live ? '보기 전용 공유 중' : '공유가 멈췄습니다') : '보기 전용으로 공유'}</Button>
      {/* 버튼 칸의 모양을 물려받지 않게 창은 밖에 그린다 */}
      {open && createPortal(<Dialog title="보기 전용 공유" width={560} onClose={() => setOpen(false)} foot={data
        ? <><Button look="warn" disabled={sending} onClick={() => change(false)}>공유 끄기</Button><span className={ui.gap} />{data.live ? <Button look="primary" icon="copy" onClick={copy}>주소 복사</Button> : <Button look="primary" disabled={off || !fresh} onClick={() => change(true)}>지금 영상으로 바꾸기</Button>}</>
        : <><Button onClick={() => setOpen(false)}>취소</Button><span className={ui.gap} /><Button look="primary" disabled={off || !fresh} onClick={() => change(true)}>공유 켜기</Button></>}>
        {!data ? <p>주소를 아는 사람은 누구나 로그인하지 않고 이 영상을 볼 수 있습니다.</p>
          : data.live ? <label><b className={ui.label}>공유 주소</b><input className={ui.input} readOnly value={url!} onFocus={(e) => e.target.select()} /></label>
          : <Notice tone="ask" icon="warn" title="영상을 다시 만들어 공유가 멈췄습니다">새 영상은 저절로 공개되지 않습니다. 확인한 뒤 바꾸면 같은 주소로 다시 열립니다.</Notice>}
        <dl className={ui.facts} style={{margin: '18px 0'}}><dt>보이는 것</dt><dd>제목, 완성 영상, 문장과 그 근거, 자료 출처</dd><dt>보이지 않는 것</dt><dd>다른 영상, 계정, 편집 내용, 직접 올린 사진의 이름, 붙여넣은 글</dd></dl>
        {got!.credits && !data?.live && <details className={css.out} open><summary>함께 공개되는 자료 출처 {got!.credits.length}개</summary><ul>{got!.credits.map((c, i) => <li key={i}><b>{c.title}</b>{c.by && ` ${c.by}`}{c.license && <span>{c.license}</span>}</li>)}</ul></details>}
        {!fresh && !(data?.live) && <Notice tone="ask" icon="warn" title="완성한 뒤에 수정한 영상입니다">근거가 영상과 맞아야 해서, 영상을 다시 만든 뒤에 공유할 수 있습니다.</Notice>}
        <p className={ui.s}>검색에는 나오지 않게 했습니다. 끄면 바로 열리지 않고 보고 있던 것도 끊깁니다. 다시 켜면 새 주소가 됩니다. 이미 받아 간 영상은 되돌릴 수 없습니다.</p>
      </Dialog>, document.body)}
    </>
  );
}

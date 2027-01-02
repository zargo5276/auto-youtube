import {useQuery} from '@tanstack/react-query';
import {Redirect} from 'wouter';
import type {JobKind} from '../../schema.ts';
import {call, type Stats} from '../about.ts';
import {HomeFrame} from '../frame.tsx';
import {Bones} from '../parts.tsx';
import {useMe} from '../site.ts';
import {Button, cx, Notice, ui} from '../ui.tsx';
import css from './Admin.module.css';

/** 운영자 지표 (docs/41 7-11). 합계만 보인다. 개인의 이름과 대본, 영상은 서버가 보내지 않는다 */
const WORK: Record<JobKind, string> = {research: '자료 조사', more: '추가 조사', outline: '구성', script: '대본 쓰기', facts: '사실 확인', dub: '더빙', refine: '검색어 만들기', compare: '바뀔 장면 찾기', find: '자료 찾기', render: '영상 만들기'};
const PATH = [['joined', '가입'], ['confirmed', '약관 확인'], ['key', '키 연결'], ['script', '대본 확정'], ['film', '첫 영상 완성'], ['download', '다운로드']] as const;
const SIGNUP = {open: '누구나 가입할 수 있습니다', invited: '초대한 이메일만 가입할 수 있습니다', closed: '가입을 받지 않습니다'};
const percent = (n: number) => `${Math.round(n * 1000) / 10}%`, num = (n: number) => n.toLocaleString('ko');

export function Admin() {
  const {me} = useMe(), {data, error, refetch, isFetching} = useQuery({queryKey: ['stats'], queryFn: () => call<Stats>('/api/stats'), enabled: me?.owner === true, retry: false});
  if (!me?.owner) return <Redirect to="/" replace />;
  return (
    <HomeFrame title="운영 현황" action={<Button size="small" icon="redo" disabled={isFetching} onClick={() => void refetch()}>새로 읽기</Button>}>
      <div className={css.page}>{error ? <Notice tone="bad" icon="warn" title="지표를 불러오지 못했습니다">{'next' in error ? String(error.next) : ''}</Notice> : data ? <Board {...data} /> : <Bones widths={['30%', '90%', '80%', '60%']} />}</div>
    </HomeFrame>
  );
}

/** 사람이 적으면 누구인지 짐작할 수 있어 서버가 수를 주지 않는다. 0명과 헷갈리지 않게 따로 적는다 */
const FEW = '회원이 5명 모이면 보입니다', FEW_MADE = '영상을 완성한 회원이 5명 모이면 보입니다';
function Board({path, joined_week, film_week, second_film, scenes, rates, visits, failed, disk, signup, missing}: Stats) {
  const few = path.joined === null, at = (key: (typeof PATH)[number][0]) => path[key] ?? 0, most = Math.max(1, at('joined')), steps = PATH.map(([key, name], i) => ({key, name, n: path[key], lost: i ? at(PATH[i - 1]![0]) - at(key) : 0})), worst = steps.reduce((a, b) => (b.lost > a.lost ? b : a)), broke = (Object.entries(failed) as [JobKind, number][]).toSorted((a, b) => b[1] - a[1]);
  const late = few ? FEW : FEW_MADE, tile = (name: string, n: number | null, unit: string, about: string, why: string): [string, string | null, string] => (n === null ? [name, null, why] : [name, `${num(n)}${unit}`, about]);
  const tiles: [string, string | null, string][] = [
    tile('7일 안에 첫 영상', film_week, '명', rates.film_week === null ? '' : `가입한 사람의 ${percent(rates.film_week)}`, FEW),
    tile('두 번째 영상', second_film, '명', rates.second_film === null ? '' : `완성한 사람의 ${percent(rates.second_film)}`, late),
    tile('맞지 않아 바꾼 장면', scenes.changed, '개', rates.changed === null ? `고른 장면 ${num(scenes.picked ?? 0)}개 가운데` : `고른 장면의 ${percent(rates.changed)}`, late),
    ['예시를 연 횟수', `${num(visits.example)}번`, `지난 30일. 첫 화면은 ${num(visits.home)}번`],
  ];
  return (
    <>
      {missing.length > 0 && <Notice tone="ask" icon="warn" title="서비스를 열기 전에 적을 값이 있습니다">서버 설정에 {missing.join(', ')} 값을 넣어 주세요. 넣기 전에는 그 자리에 “준비 중”이라고 보입니다.</Notice>}
      <section aria-labelledby="path"><div className={css.title}><h2 id="path">가입부터 다운로드까지</h2><span className={ui.s}>{joined_week !== null && `이번 주 가입 ${num(joined_week)}명. `}{SIGNUP[signup]}</span></div>
        <ol className={css.path}>{steps.map(({key, name, n, lost}) => <li key={key} title={n === null ? undefined : `${name} ${n}명${lost ? `, 앞 단계보다 ${lost}명 줄었습니다` : ''}`}><span>{name}</span><i><b style={{width: `${((n ?? 0) / most) * 100}%`}} /></i><strong>{n !== null && `${num(n)}명`}</strong><span className={cx(ui.s, key === worst.key && worst.lost > 0 && css.worst)}>{lost > 0 && `${num(lost)}명 멈춤`}</span></li>)}</ol>
        <p>{few ? `${FEW}. 그 전에는 누구인지 짐작할 수 있어 수를 숨깁니다.` : path.joined === 0 ? '아직 가입한 사람이 없습니다.' : worst.lost > 0 ? <>가장 많이 멈춘 곳은 <b>{worst.name}</b> 앞입니다. {num(worst.lost)}명이 넘어가지 않았습니다.</> : '중간에 멈춘 사람이 없습니다.'}</p></section>
      <dl className={css.tiles}>{tiles.map(([name, value, about]) => <div key={name}><dt>{name}</dt><dd>{value ?? <span className={css.none}>아직 숨김</span>}<small>{about}</small></dd></div>)}</dl>
      <div className={css.two}>
        <section><h2>실패한 작업</h2><p className={ui.s}>지난 30일</p>{broke.length ? <table className={css.table}><tbody>{broke.map(([kind, n]) => <tr key={kind}><th scope="row">{WORK[kind]}</th><td>{num(n)}번</td></tr>)}</tbody></table> : <p>실패한 작업이 없습니다.</p>}</section>
        <section><h2>서버</h2><p className={ui.s}>지금</p><div className={css.disk}><span>디스크</span><i role="img" aria-label={`디스크 ${percent(disk.used)} 사용`}><b style={{width: percent(disk.used)}} /></i><strong>{percent(disk.used)}</strong></div><p>{disk.used >= 0.9 ? '빈 공간이 얼마 남지 않았습니다. 오래된 영상을 지우거나 디스크를 늘려 주세요.' : '서버 비용은 서버를 빌린 회사의 화면에서 확인해 주세요.'}</p></section>
      </div>
      <p className={ui.s}>운영자가 만든 영상은 세지 않습니다. 회원이 5명보다 적으면 누구인지 짐작할 수 있어 수와 비율을 보이지 않습니다.</p>
    </>
  );
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {alikeOf, roleOf, startOf, type Told} from '../src/alike.ts';
import {cautionOf} from '../src/caution.ts';

const told = (id: string, names: string[], more: Partial<Told> = {}): Told => ({id, title: `영상 ${id}`, sections: names.map((name) => ({name, content: ''})), opening: '', template: {id: 'basic', name: '기본'}, ...more});
const TIME = ['발사 날 아침', '떠다니는 부스러기', '의회가 화난 까닭', '그 뒤의 규칙'], OTHER = [told('b', ['연필을 깎던 아이', '지우개 공장', '특허 다툼', '책상 위의 색']), told('c', ['고래의 노래', '항구의 소리', '바다 밑 마이크']), told('d', ['빵집 간판', '금박을 입히는 손', '밤의 거리'])];

test('견줄 영상이 세 편이 안 되면 알리지 않는다', () => {
  const twin = told('a', ['출항 날 아침', '가라앉는 배', '배가 기운 까닭', '그 뒤의 조사']);
  assert.equal(alikeOf(told('me', TIME), [twin, ...OTHER.slice(0, 1)]), null);
  assert.ok(alikeOf(told('me', TIME), [twin, ...OTHER.slice(0, 2)]));
});

test('이야기 순서가 겹치면 어느 영상의 어느 구간인지 말하고 다른 순서를 권한다', () => {
  const found = alikeOf(told('me', TIME), [told('a', ['출항 날 아침', '가라앉는 배', '배가 기운 까닭', '그 뒤의 조사']), ...OTHER])!;
  assert.deepEqual(found.with.map((w) => [w.id, w.order, w.start, w.template]), [['a', ['발사 날 아침', '의회가 화난 까닭', '그 뒤의 규칙'], null, '기본']]);
  assert.match(found.try, /결과를 먼저/);
  assert.equal(found.front, true);
  // 권한 대로 마지막 구간을 앞으로 옮기면 알림이 사라진다
  assert.equal(alikeOf(told('me', [TIME[3]!, ...TIME.slice(0, 3)]), [told('a', ['출항 날 아침', '가라앉는 배', '배가 기운 까닭', '그 뒤의 조사']), ...OTHER]), null);
});

test('템플릿만 같거나, 이름으로 알 수 없는 구간만 있으면 알리지 않는다', () => {
  assert.equal(alikeOf(told('me', ['주머니', '부스러기', '의회']), OTHER), null);
  assert.equal(alikeOf(told('me', TIME), OTHER), null);
});

test('시작 방식은 최근 영상 두 편에서 되풀이될 때만 알린다', () => {
  const me = told('me', ['주머니', '부스러기', '의회'], {opening: '그는 왜 샌드위치를 숨겼을까?'}), same = (o: Told) => ({...o, opening: '간판은 왜 금색일까?'});
  assert.equal(alikeOf(me, [same(OTHER[0]!), OTHER[1]!, OTHER[2]!]), null);
  const found = alikeOf(me, [same(OTHER[0]!), same(OTHER[1]!), OTHER[2]!])!;
  assert.deepEqual(found.with.map((w) => [w.id, w.order, w.start]), [['b', null, '“왜”를 묻는 질문으로'], ['c', null, '“왜”를 묻는 질문으로']]);
  assert.equal(found.front, false);
});

test('최근 다섯 편만 본다', () => {
  const twin = told('old', ['출항 날 아침', '가라앉는 배', '배가 기운 까닭', '그 뒤의 조사']);
  assert.equal(alikeOf(told('me', TIME), [...OTHER, ...OTHER.slice(0, 2), twin]), null);
});

test('구간의 역할과 시작 방식을 글자로 읽는다', () => {
  assert.deepEqual(['왜 숨겼을까?', '그 뒤', '화난 까닭', '둘의 차이', '발사 날 아침', '주머니'].map(roleOf), ['ask', 'after', 'why', 'versus', 'first', 'middle']);
  assert.deepEqual(['1965년 3월, 로켓이 섰습니다.', '누가 샀을까?', '여러분은 드셔 보셨나요?', '샌드위치가 떠다닙니다.'].map(startOf), ['날짜나 때를 말하며', '“누구”를 묻는 질문으로', '질문으로', null]);
});

test('건강, 돈, 법, 정치를 조언하는 주제에만 주의를 보인다', () => {
  const yes: [string, string][] = [['혈압을 낮추는 음식 다섯 가지', 'health'], ['감기 예방에 좋은 습관', 'health'], ['간헐적 단식의 효과', 'health'], ['20대 재테크 시작하기', 'money'], ['돈 모으는 방법', 'money'], ['비트코인은 지금 사도 될까', 'money'], ['전세 사기 피하는 법', 'law'], ['상속 절차에서 알아야 할 것', 'law'], ['이번 대선 후보 공약 비교', 'politics'], ['대통령의 정책을 평가한다', 'politics']];
  for (const [text, field] of yes) assert.equal(cautionOf(text), field, text);
  const no = ['우주로 간 샌드위치', '조선의 법은 왜 엄했을까', '로마의 정치가 카이사르', '링컨 대통령의 마지막 밤', '돈가스는 어디에서 왔을까', '종이를 만드는 방법', '유리병을 만드는 방법', '건강한 산호초의 색', '페니실린을 발견한 날', '1929년 주식이 무너진 날', '동전의 톱니는 왜 있을까', '방법을 찾은 사람들', '정치망 어업의 하루', '암호를 푸는 기계', '중세의 약초 정원', '미국 독립과 세금', '백신을 처음 맞은 소년', '돈의 얼굴은 누가 고를까', '고대 이집트의 치료사', '선거 포스터의 역사', '보험은 어디에서 시작됐나', '잠수부는 바닷속에서 무엇을 먹을까', '', '   '];
  assert.deepEqual(no.filter((text) => cautionOf(text) !== null), []);
  assert.equal(cautionOf('우주 이야기', null, undefined), null);
});

/* 서버: 내 폴더만 읽고, 쇼츠와 사본은 견주지 않는다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-alike-'));
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));
test('서버는 쇼츠, 사본, 구성이 없는 영상, 읽지 못하는 영상을 빼고 견준다', async () => {
  process.env.DATA_DIR = dir;
  const {alikeTo} = await import('../src/server/alike.ts'), {DATA} = await import('../src/server/account.ts');
  assert.equal(path.resolve(DATA), path.resolve(dir), '시험 폴더에서만 한다');
  const sample = path.join(import.meta.dirname, '../samples/space-sandwich'), read = (name: string) => JSON.parse(fs.readFileSync(path.join(sample, `${name}.json`), 'utf8'));
  const put = (id: string, day: number, names: string[], more: object = {}) => {
    const to = path.join(dir, 'projects', id);
    fs.mkdirSync(to, {recursive: true});
    fs.writeFileSync(path.join(to, 'project.json'), JSON.stringify({...read('project'), id, title: id, created: new Date(Date.UTC(2027, 0, day)).toISOString(), ...more}));
    fs.writeFileSync(path.join(to, 'script.json'), JSON.stringify({...read('script'), lines: [], sections: names.map((name, i) => ({...read('script').sections[0], id: `s${i}`, name}))}));
  };
  const twin = ['출항 날 아침', '가라앉는 배', '배가 기운 까닭', '그 뒤의 조사'];
  put('20270101-mine', 9, TIME);
  put('20270101-copy', 8, TIME);
  put('20270101-aaaa', 7, twin, {origin: {project: '20270101-mine', title: '롱폼', at: new Date().toISOString(), lines: [{id: '01', no: 1, text: '문장'}]}});
  put('20270101-none', 6, []);
  fs.mkdirSync(path.join(dir, 'projects', '20270101-hurt'));
  fs.writeFileSync(path.join(dir, 'projects', '20270101-hurt', 'project.json'), '{');
  put('20270101-bbbb', 5, OTHER[0]!.sections.map((s) => s.name));
  put('20270101-cccc', 4, OTHER[1]!.sections.map((s) => s.name));
  assert.equal(alikeTo('20270101-mine'), null);
  put('20270101-dddd', 3, twin);
  assert.deepEqual(alikeTo('20270101-mine')?.with.map((w) => w.id), ['20270101-dddd']);
});

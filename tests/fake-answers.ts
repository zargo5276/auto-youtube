/** 일마다 받은 것에 맞춰 지어낸 답. 가짜 claude가 쓴다 */
type Row = Record<string, any>;

export const PAGES = [
  {url: 'https://history.example/gemini', title: 'Gemini 3 and the sandwich', text: ['Two hours before launch, John Young ate a steak breakfast with his crew.', 'Young had hidden a corned beef sandwich in the pocket of his space suit.', 'About two hours into the flight, he took the sandwich out and offered it to Grissom.', 'Crumbs began to float around the cabin, so the sandwich went back into the pocket after 10 seconds.']},
  {url: 'https://records.example/hearing', title: 'House hearing on Gemini 3', text: ['Members of the House asked NASA about the sandwich during a budget hearing in 1965.', 'From the next flight on, every item carried on board had to be listed in advance.', 'Young was not formally disciplined and flew in space 5 more times.']},
];

/** 받은 글에서 태그 하나의 내용을 꺼낸다 */
const given = (input: string, name: string): any => {
  const body = new RegExp(`<${name}(-material-\\w+)?>\\n([\\s\\S]*?)\\n</${name}\\1>`).exec(input)?.[2];
  if (body === undefined) return undefined;
  try { return JSON.parse(body); } catch { return body; }
};
const cut = (text: string) => { const words = text.split(' '), half = Math.ceil(words.length / 2); return text.replace(/\s/g, '').length > 24 ? [words.slice(0, half).join(' ') + ' ', words.slice(half).join(' ')] : [text]; };

export function answerFor(task: string, input: string): unknown {
  const cards: Row[] = given(input, 'materials') ?? [], found: Row[] = given(input, 'found') ?? [], card = (i: number) => cards[i % cards.length]?.id as string;
  switch (task) {
    case 'ideas': return {ideas: [
      {topic: '우주 비행사들이 몰래 가져간 물건', reason: '같은 소재를 더 넓게 다룹니다'}, {topic: '우주 음식은 왜 맛이 없었을까', reason: '샌드위치를 챙긴 까닭에 집중합니다'}, {topic: '제미니 3호의 짧은 비행', reason: '그 비행 전체를 시간순으로 따라갑니다'},
    ]};
    case 'topic': return {
      understood: {search: ['제미니 3호에 실린 샌드위치', '존 영'], opinions: ['작은 장난이 규칙을 만든 이야기로 풀고 싶다']},
      suggestions: given(input, 'request') ? [{field: 'detail', reason: '부탁한 대로 쉬운 말로 풀도록 적습니다.', text: '어린이도 이해할 수 있게 쉬운 말로 해 주세요.'}] : [
        {field: 'topic', reason: '기간이 넓습니다. 한 번의 비행으로 좁힐까요?', text: '제미니 3호에 몰래 실린 샌드위치'}, {field: 'detail', reason: '꼭 보여 줄 장면을 적으면 자료를 더 정확하게 찾을 수 있습니다.', text: '샌드위치를 꺼낸 순간과 그 뒤에 생긴 규칙을 꼭 다뤄 주세요.'},
        {field: 'detail', reason: '말투를 정해 두면 대본의 분위기가 일정해집니다.', text: '말투는 친구에게 들려주듯 편하게 해 주세요.'},
      ],
    };
    case 'search': return {
      status: 'ok', premise: {ok: true, note: ''}, pages: PAGES.map(({url, title}) => ({url, title, why: '사건의 순서를 확인한다'})),
      media: [{source: 'commons', q: 'John Young Gemini 3', looking_for: '존 영의 사진'}, {source: 'nasa', q: 'Gemini 3', looking_for: '발사 장면'}, {source: 'pixabay', q: 'steak breakfast', looking_for: '스테이크'}], missing: [], notes: [],
    };
    case 'cards': return {
      materials: (given(input, 'pages') as Row[]).flatMap((p) => (p.text as string).split('\n').map((quote, i) => ({id: `x${i}`, page_id: p.id, claim: `${quote.slice(0, 20)}에 관한 사실`, quote, quote_ko: /[가-힣]/.test(quote) ? null : `번역: ${quote.slice(0, 30)}`, publisher: p.title, published: null, source_type: 'official'}))), notes: [],
    };
    case 'directions': return {
      status: 'ok', missing: [], notes: [],
      directions: ['샌드위치 하나가 규칙을 바꾼 날', '우주 비행사는 왜 우주 음식을 싫어했을까', '빵 부스러기가 우주선에 위험한 까닭'].map((title, i) => ({
        id: `${i}`, title, question: `${title}?`, summary: '한 사람의 장난에서 시작해 새 규칙이 생긴 까닭으로 끝나는 이야기입니다.', reason: '실제 사진과 영상이 남아 있어 장면을 채우기 쉽습니다.',
        source_ids: [card(i)], media_ids: found.slice(0, 9 - i * 4).map((m) => m.id), needs: [],
      })),
      media: found.map((m, i) => ({id: m.id, relation: m.source === 'pixabay' ? 'reference' : i % 4 === 3 ? 'related' : i % 7 === 6 ? 'off' : 'real', reason: '설명에 이름이 있다'})),
    };
    case 'outline': {
      const only = given(input, 'only'), seconds = given(input, 'length')?.seconds ?? 30, names = ['발사 날 아침', '우주로 간 샌드위치', '짧은 식사', '그 뒤'];
      const section = (id: string, name: string, i: number) => ({id, name, content: `${name}에 있었던 일을 보여 줍니다. 왜 그랬는지 궁금하게 만듭니다.`, seconds: seconds / 4, source_ids: [card(i)], shows: ['존 영의 아침 식사', '우주복 주머니와 샌드위치']});
      const titles = ['샌드위치 하나가 우주 규칙을 바꾼 날', '우주로 몰래 간 샌드위치', 'NASA는 왜 샌드위치를 막았을까'].map((text) => ({text: only ? `${text} (새 제목)` : text, source_ids: [card(0)]}));
      return {
        status: 'ok', promise: '샌드위치 하나가 왜 규칙을 만들었는지 알게 된다.', missing: [], notes: [], titles: only && only !== 'titles' ? [] : titles,
        sections: only === 'titles' ? [] : only ? [section(only, '새로 쓴 구간', 1)] : names.map((n, i) => section(`s${i}`, n, i)),
      };
    }
    case 'script': {
      const current: Row[] | undefined = given(input, 'current'), fix: Row[] = given(input, 'fix') ?? [], outline: Row[] = given(input, 'outline'), {max} = given(input, 'length');
      if (current && fix.length) return {status: 'ok', missing: [], notes: [], lines: current.map(({by: _, ...l}) => (fix.some((f) => f.id === l.id) ? {...l, text: '다음 비행부터는 가져갈 물건을 미리 적어 냈습니다.'} : l))};
      const base = [['fact', '발사 두 시간 전, 존 영은 스테이크를 먹었습니다.'], ['link', '그런데 주머니가 조금 불룩했거든요.'], ['fact', '비행 2시간쯤, 존 영이 샌드위치를 꺼냅니다.'], ['fact', '부스러기가 떠다니자 10초 만에 다시 넣었어요.'], ['fact', '의회가 이 일을 묻자 규칙이 생겼습니다.'], ['fact', '존 영은 그 뒤로 5번 더 우주로 갔죠.']] as const;
      const lines: Row[] = [];
      let size = 0;
      for (let i = 0; size < max - 25; i++) {
        const [kind, text] = base[i % base.length]!;
        lines.push({kind, text: i < base.length ? text : `${Math.floor(i / base.length) + 1}번째 이야기로, ${text}`, source_ids: kind === 'fact' ? [card(i)] : []});
        size += lines.at(-1)!.text.replace(/\s/g, '').length;
      }
      for (const l of lines) if (/\d/.test(l.text)) Object.assign(l, {kind: 'fact', source_ids: [card(1)]});
      const kept = (current ?? []).filter((l) => l.by !== 'ai').map(({by: _, ...l}) => l);
      return {status: 'ok', missing: [], notes: [], lines: [...lines.map((l, i) => ({...l, id: String(i + 1).padStart(2, '0'), section_id: outline[Math.floor((i / lines.length) * outline.length)]!.id})), ...kept]};
    }
    case 'line': {
      const job = given(input, 'job'), line = given(input, 'line'), option = (text: string) => ({text, kind: line.kind, source_ids: line.source_ids.length ? line.source_ids : [card(0)]});
      return {options: job === 'hooks' ? ['우주에서 샌드위치를 꺼내면 어떻게 될까요?', '우주선에 신고하지 않은 짐이 하나 있었습니다.', '샌드위치 하나 때문에 규칙이 바뀌었습니다.'].map(option) : [option(job === 'continue' ? '그렇게 이야기는 다음 비행으로 이어집니다.' : '존 영의 아침 메뉴는 스테이크였습니다.')], note: null};
    }
    case 'shots': if (given(input, 'phrases')) return {
      notes: [], phrases: (given(input, 'phrases') as Row[]).map(({asks, ...p}) => {
        const sentences = (given(input, 'asks') as Row[]).filter((a) => asks.includes(a.id)).map((a) => a.sentence);
        return {...p, want: given(input, 'reference_ok') ? p.want : 'real', shows: [p.shows, ...sentences].join(' / '), queries: p.queries.length ? p.queries : [{source: given(input, 'sources')[0], q: 'Gemini 3'}], hard: null, ask_ids: asks};
      }),
    }; return {
      notes: [], phrases: (given(input, 'lines') as Row[]).flatMap((l) => cut(l.text).map((text, i) => ({
        id: `${l.id}${'ab'[i]}`, line_id: l.id, text, method: l.text.includes('의회') ? 'draw' : 'find', want: 'real', shows: '존 영이 우주복을 입고 서 있는 모습', must_match: ['존 영'], prefer: [], avoid: [], media: 'any', queries: [{source: 'nasa', q: `John Young suit ${Number(l.id) * 2 + i}`}, {source: 'commons', q: `John Young ${Number(l.id) * 2 + i}`}, {source: 'pixabay', q: 'steak'}],
        draw: l.text.includes('의회') ? {kind: 'map', country: '미국', region: '컬럼비아 특별구', place: '워싱턴', region_label: '워싱턴', place_label: '의회'} : null,
        hard: l.text.includes('떠다니') ? '부스러기만 찍은 사진이 거의 없습니다. 우주선 조종석 사진으로 대신할 수 있습니다.' : null, ask_ids: [],
      }))),
    };
    case 'review-script': return {
      results: [{check_id: 'C2', verdict: 'met', reason: '원문과 같다', evidence: (given(input, 'script') as Row[]).filter((l) => l.kind === 'fact').map((l) => ({target_id: l.id, quote: l.text, source_id: l.source_ids[0] ?? null, source_quote: null}))}], issues: [], for_human: [],
    };
    case 'asks': return {
      notes: [], questions: (given(input, 'asks') as Row[]).slice(0, 1).map((a) => ({ask_id: a.id, text: '비행 중 사진이 없으면 무엇을 사용할까요?', options: [{label: '발사 직전, 창 너머로 찍은 사진', effect: '인물이 보입니다'}, {label: '멀리서 본 발사', effect: '인물은 보이지 않습니다'}], recommended: '발사 직전, 창 너머로 찍은 사진'})),
      asks: (given(input, 'asks') as Row[]).map((a) => ({id: a.id, sentence: `${a.raw}, 그날의 실제 사진으로 찾겠습니다.`, must_match: ['존 영'], prefer: ['가까운 구도'], avoid: [a.exclude].filter(Boolean), media: 'any', affects: [], kept: [{raw_part: a.raw, as: '그대로 반영'}], assumed: ['1965년 3월 23일의 비행으로 정했습니다.'], left_out: []})),
    };
    case 'pick': return {
      picks: (given(input, 'scenes') as Row[]).map((s) => {
        const mine = (given(input, 'candidates') as Row[]).filter((c) => c.scene === s.id);
        return {phrase_id: s.id, choice: mine[0]!.label, focus: [0.3, 0.4], sure: !s.text.includes('불룩'), reason: s.text.includes('불룩') ? '주머니가 잘 보이지 않아 확인이 필요합니다.' : '그날의 존 영이 크게 보입니다.', candidates: mine.map((c) => ({label: c.label, sees: '우주복을 입은 사람', relation: 'real', verdict: 'fit', problem: null}))};
      }),
    };
    case 'publish': return {description: '1965년, 우주 비행사가 샌드위치를 몰래 가져갔습니다.', title_fix: '우주에 몰래 간 샌드위치', title_reason: '더 짧고 대본과 맞습니다.'};
    case 'review-scenes': return {
      results: [{check_id: 'S1', verdict: 'met', reason: '대사와 같은 것을 보여 준다', evidence: (given(input, 'scenes') as Row[]).map((s) => ({target_id: s.id, quote: '우주복을 입은 사람', source_id: null, source_quote: null}))}], issues: [], for_human: [],
    };
    default: throw new Error(`모르는 일 ${task}`);
  }
}

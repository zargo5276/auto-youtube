/** 일마다 받은 것에 맞춰 지어낸 답. 가짜 claude가 쓴다 */
type Row = Record<string, any>;

export const PAGES = [
  {url: 'https://history.example/gemini', title: 'Gemini 3 and the sandwich', text: ['Two hours before launch, John Young ate a steak breakfast with his crew.', 'Young had hidden a corned beef sandwich in the pocket of his space suit.', 'About two hours into the flight, he took the sandwich out and offered it to Grissom.', 'Crumbs began to float around the cabin, so the sandwich went back into the pocket after 10 seconds.']},
  {url: 'https://records.example/hearing', title: 'House hearing on Gemini 3', text: ['Members of the House asked NASA about the sandwich during a budget hearing in 1965.', 'From the next flight on, every item carried on board had to be listed in advance.', 'Young was not formally disciplined and flew in space 5 more times.']},
];

const IDEAS = ['우주 비행사들이 몰래 가져간 물건', '우주 음식은 왜 봉지에 담았을까', '제미니 삼호의 짧은 비행', '잠수부는 바닷속에서 무엇을 먹을까', '등대지기의 저녁 식탁', '도서관의 가장 무거운 책', '빵집 간판은 왜 금색일까', '시계탑을 고치는 사람들', '지하철 노선도를 처음 그린 손', '소금은 어떻게 길을 만들었나', '연필 끝에 지우개가 달리기까지', '항구의 고양이는 누가 돌볼까', '우표에 그려진 새들', '극장 의자는 왜 빨간색일까', '얼음 장수가 사라진 거리', '비 오는 날의 우산 수리점'];
/** 항목마다 추천 묶음 둘 */
const BRIEF: Record<string, string[][]> = {
  viewer: [['우주 이야기를 처음 듣는 사람', '우주에 관심이 많은 사람', '20대 직장인'], ['가볍게 쉬면서 볼 사람', '역사 이야기를 좋아하는 사람', '과학이 어려운 사람']],
  angle: [['작은 장난이 왜 문제가 되었나', '그 안에 있던 두 사람', '지금의 우주 음식과 비교'], ['규칙은 어떻게 만들어지나', '우주에서 먹는다는 것', '화를 낸 사람들의 입장']],
  parts: [['발사 날 아침', '샌드위치가 우주로 간 길', '꺼내 먹은 순간', '그 뒤에 생긴 규칙'], ['우주 음식에 대한 불만', '주머니 속의 샌드위치', '떠다니는 부스러기', '의회의 반응']],
  leave_out: [['어려운 비행 기술', '두 사람의 가족 이야기'], ['다른 비행의 사고']],
  question: [['우주에 샌드위치를 가져가면 안 되는 걸까?', '주머니 속에 무엇이 들어 있었을까?', '그는 왜 숨겼을까?'], ['빵 한 조각이 왜 위험할까?', '누가 샌드위치를 사 왔을까?', '우주의 간식은 누가 고를까?']],
  ending: [['처음의 아침 식탁으로 돌아가기', '지금 우리에게 주는 의미', '시청자에게 질문하기'], ['지금의 우주 식탁 보여 주기', '한 줄 농담으로 끝내기', '빈 주머니로 끝내기']],
  tone: [['가볍고 따뜻하게, 옛 사진 느낌', '차분한 해설, 기록 영상 느낌', '친구에게 말하듯, 밝은 느낌'], ['조용히 긴장되게, 어두운 화면', '재치 있게, 만화책 같은 색', '담백하게, 신문 기사처럼']],
};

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
    case 'ideas': {
      const seen: string[] = given(input, 'seen') ?? [], missing = given(input, 'missing');
      return {ideas: (missing ? ['공공 기록이 남은 옛 빵집', ...IDEAS] : IDEAS).filter((topic) => !seen.includes(topic)).slice(0, 8).map((topic) => ({topic, question: '문이 닫히기 전, 마지막으로 무엇을 했을까?', shows: '우주복, 우주 음식, 발사 장면', search: {commons: topic.slice(0, 12), nasa: topic.includes('우주') ? 'Gemini 3' : null, pixabay: topic.includes('빵') ? 'bakery' : null}}))};
    }
    case 'brief': {
      const items: string[] = given(input, 'items'), current: Row = given(input, 'current') ?? {}, locked: Row = given(input, 'locked') ?? {}, detail: string = given(input, 'detail') ?? '', request: string | undefined = given(input, 'request'), searched = given(input, 'materials') !== undefined;
      // 보여 준 적 없는 묶음을 낸다
      const optionsOf = (item: string): string[] => { const sets = BRIEF[item]!, shown = JSON.stringify(current[item] ?? ''); return searched && item !== 'tone' ? sets[0]!.map((x) => `${x} (자료)`) : sets.find((set) => !shown.includes(set[0]!)) ?? sets[0]!; };
      if (request) return {items: (request.includes('질문') ? ['question'] : ['parts']).map((item) => ({item, options: item === 'parts' ? ['발사 날 아침', '규칙이 생긴 과정', '지금의 규칙'] : ['규칙은 누가 정했을까?'], said: null})), conflicts: [], say: request.includes('질문') ? '시작 질문을 바꾸려면 잠금을 풀어야 합니다.' : '다룰 부분에 규칙이 생긴 과정을 넣었습니다.'};
      return {
        items: items.map((item) => ({item, options: item === 'tone' && detail.includes('쉬운 말') ? ['쉬운 말로 편하게', ...optionsOf(item)] : optionsOf(item), said: item === 'tone' && detail.includes('쉬운 말') ? '쉬운 말' : null})),
        conflicts: searched ? Object.entries(locked).filter(([, v]) => JSON.stringify(v).includes('두 개')).map(([item]) => ({item, note: '자료에는 샌드위치가 하나였다고 적혀 있습니다.'})) : [], say: null,
      };
    }
    case 'topic': return {understood: {search: ['제미니 3호에 실린 샌드위치', '존 영'], opinions: ['작은 장난이 규칙을 만든 이야기로 풀고 싶다'], avoid: given(input, 'leave_out') ? ['비행 기술'] : []}};
    case 'template': return templateAnswer(input);
    case 'reference': return TUBE;
    case 'edit': {
      const said = String(given(input, 'given')?.request ?? given(input, 'request') ?? input), none = Object.fromEntries(['place', 'font', 'size', 'color', 'outline_color', 'outline_size', 'back', 'back_color', 'back_opacity', 'back_pad', 'back_round', 'line_side', 'line_color', 'line_thick', 'mark_numbers', 'mark_color', 'move', 'power', 'scene_transition', 'section_transition', 'transition_seconds', 'tone', 'grain', 'credit'].map((k) => [k, null]));
      const music = {on: null, sections: null, song: null, below: null, duck: null};
      if (said.includes('음악을 작게')) return {all: null, scenes: [], sound: {music: {...music, below: 20}, effects: []}, say: '음악을 작게 바꿉니다.', cannot: null};
      return said.includes('위로') ? {all: {...none, place: 'tc'}, scenes: [], sound: null, say: '자막을 위 가운데로 옮깁니다.', cannot: null} : said.includes('흑백') ? {all: {...none, tone: 'mono'}, scenes: [], sound: null, say: '색감을 흑백으로 바꿉니다.', cannot: null}
        : {all: null, scenes: [], sound: null, say: '', cannot: '로고를 움직이는 기능은 없습니다. 화면 메뉴에서 로고의 자리와 크기를 바꿀 수 있습니다.'};
    }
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
        id: `${i}`, title, question: `${title}?`, summary: '한 사람의 장난에서 시작해 새 규칙이 생긴 까닭으로 끝나는 이야기입니다.', reason: '실제 사진과 영상이 남아 있어 장면을 채우기 쉽습니다.', angle: `${title}을 보는 관점`, ending: '의회의 물음으로 끝내기',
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
        return {...p, want: given(input, 'reference_ok') ? p.want : 'real', shows: [p.shows, ...sentences].join(' / '), queries: p.queries.length ? p.queries : [{source: given(input, 'sources')[0], q: 'Gemini 3'}], hard: null, people: p.people ?? [], event: p.event ?? false, ask_ids: asks};
      }),
    }; return {
      notes: [], phrases: (given(input, 'lines') as Row[]).flatMap((l) => cut(l.text).map((text, i) => ({
        id: `${l.id}${'ab'[i]}`, line_id: l.id, text, method: l.text.includes('의회') ? 'draw' : 'find', want: 'real', shows: '존 영이 우주복을 입고 서 있는 모습', must_match: ['존 영'], prefer: [], avoid: [], media: 'any', queries: [{source: 'nasa', q: `John Young suit ${Number(l.id) * 2 + i}`}, {source: 'commons', q: `John Young ${Number(l.id) * 2 + i}`}, {source: 'pixabay', q: 'steak'}],
        draw: l.text.includes('의회') ? {kind: 'map', country: '미국', region: '컬럼비아 특별구', place: '워싱턴', region_label: '워싱턴', place_label: '의회'} : null,
        hard: l.text.includes('떠다니') ? '부스러기만 찍은 사진이 거의 없습니다. 우주선 조종석 사진으로 대신할 수 있습니다.' : null, people: ['존 영(John Young)'], event: true, ask_ids: [],
      }))),
    };
    case 'order': return input.includes('<real>\ntrue') || input.includes('<real>true') ? {image: null, clip: null, instead: [{kind: 'thing', shows: '빈 조종석의 계기판에 불이 켜져 있다'}, {kind: 'place', shows: '새벽의 빈 발사대'}, {kind: 'symbol', shows: '구름 사이로 번지는 빛'}]} : {image: '새벽빛이 드는 창가의 빵. 글자는 넣지 않는다.', clip: 'Bread by a window at dawn, single continuous shot, no scene cuts. No dialogue.', instead: []};
    case 'review-script': return {
      results: [{check_id: 'C2', verdict: 'met', reason: '원문과 같다', evidence: (given(input, 'script') as Row[]).filter((l) => l.kind === 'fact').map((l) => ({target_id: l.id, quote: l.text, source_id: l.source_ids[0] ?? null, source_quote: null}))}], issues: [], for_human: [],
    };
    case 'fact-check': return {
      notes: [], lines: (given(input, 'check') as Row[]).map((l, i) => { const c = cards[i % cards.length]!; return {id: l.id, verdict: 'right', reason: '이름과 숫자가 원문과 같습니다.', fix: null, sources: [{url: c.url, title: 'Gemini 3 기록', publisher: c.publisher, kind: 'official', quote: c.quote, quote_ko: '우리말로 옮긴 글'}]}; }),
    };
    case 'asks': return {
      notes: [], questions: (given(input, 'asks') as Row[]).slice(0, 1).map((a) => ({ask_id: a.id, text: '비행 중 사진이 없으면 무엇을 사용할까요?', options: [{label: '발사 직전, 창 너머로 찍은 사진', effect: '인물이 보입니다'}, {label: '멀리서 본 발사', effect: '인물은 보이지 않습니다'}], recommended: '발사 직전, 창 너머로 찍은 사진'})),
      asks: (given(input, 'asks') as Row[]).map((a) => ({id: a.id, sentence: `${a.raw}, 그날의 실제 사진으로 찾겠습니다.`, must_match: ['존 영'], prefer: ['가까운 구도'], avoid: [a.exclude].filter(Boolean), media: 'any', affects: [], kept: [{raw_part: a.raw, as: '그대로 반영'}], assumed: ['1965년 3월 23일의 비행으로 정했습니다.'], left_out: []})),
    };
    case 'pick': return {
      picks: (given(input, 'scenes') as Row[]).map((s) => {
        const mine = (given(input, 'candidates') as Row[]).filter((c) => c.scene === s.id);
        return {phrase_id: s.id, choice: mine[0]!.label, focus: [0.3, 0.4], sure: !s.text.includes('불룩'), reason: s.text.includes('불룩') ? '주머니가 잘 보이지 않아 확인이 필요합니다.' : '그날의 존 영이 크게 보입니다.', candidates: mine.map((c) => ({label: c.label, sees: '우주복을 입은 사람', relation: 'real', verdict: 'fit', problem: null})),
          // 검사가 부탁한 장면에서만 표시할 자리를 짚는다. 이름은 설명에 없는 것이다
          mark: s.prefer?.includes('표시') ? {kind: 'ring', at: [0.3, 0.4], size: [0.2, 0.3], name: '주머니', evidence: '설명에 없는 말'} : null};
      }),
    };
    case 'shorts': {
      // 앞에서부터 길이에 맞게 겹치지 않는 묶음을 고른다. 이미 낸 곳은 피한다
      const lines = given(input, 'script') as Row[], {min, max} = given(input, 'seconds'), made: Row[] = given(input, 'made') ?? [], taken = new Set(made.flatMap((r) => { const a = lines.findIndex((l) => l.id === r.from), b = lines.findIndex((l) => l.id === r.to); return lines.slice(a, b + 1).map((l) => l.id); })), options: Row[] = [];
      for (let i = 0; i < lines.length && options.length < given(input, 'count'); i++) {
        let j = i;
        while (j < lines.length && !taken.has(lines[j]!.id) && lines[j]!.start + lines[j]!.seconds - lines[i]!.start < min) j++;
        if (j >= lines.length || taken.has(lines[j]!.id) || j === i || lines[j]!.start + lines[j]!.seconds - lines[i]!.start > max + 3) continue;
        options.push({from: lines[i]!.id, to: lines[j]!.id, title: ['주머니 속에서 나온 샌드위치', '10초 만에 끝난 식사', '빵 한 조각이 만든 규칙'][options.length], question: '왜 샌드위치를 숨겼을까?', why: ['아침 식사로 시작해 주머니에서 샌드위치가 나오며 끝납니다.', '부스러기가 떠다니는 순간과 그 결과가 함께 있습니다.', '의회가 물은 까닭과 새로 생긴 규칙이 이어집니다.'][options.length]});
        i = j;
      }
      return {options, note: null};
    }
    case 'shorts-ends': {
      const lines = given(input, 'lines') as Row[], source_ids = [card(0)].filter(Boolean);
      return {
        first: [{text: '우주선에 신고하지 않은 짐이 하나 있었습니다.', kind: 'fact', source_ids, why: '숨긴 물건으로 시작해 다음이 궁금해집니다.'}, {text: '우주에서 샌드위치를 꺼내면 어떻게 될까요?', kind: 'link', source_ids: [], why: '질문으로 시작해 무슨 이야기인지 바로 알 수 있습니다.'}],
        last: [{text: '존 영의 주머니에는 이제 아무것도 없었습니다.', kind: 'fact', source_ids, why: '처음의 물건으로 돌아와 이야기가 닫힙니다.'}, {text: '샌드위치 하나로 생긴 일이었습니다.', kind: 'opinion', source_ids: [], why: '답을 짧게 되짚으며 멈춥니다.'}],
        loose: lines.slice(1, -1).filter((l) => l.text.includes('부스러기')).slice(0, 1).map((l) => ({id: l.id, words: '부스러기가'})),
      };
    }
    case 'publish': return given(input, 'shorts') ? {description: `왜 샌드위치를 숨겼을까요? 전체 이야기는 “${given(input, 'shorts').from}” 영상에 있습니다.`, title_fix: null, title_reason: null} : {description: '1965년, 우주 비행사가 샌드위치를 몰래 가져갔습니다.', title_fix: '우주에 몰래 간 샌드위치', title_reason: '더 짧고 대본과 맞습니다.'};
    case 'review-scenes': return {
      results: [{check_id: 'S1', verdict: 'met', reason: '대사와 같은 것을 보여 준다', evidence: (given(input, 'scenes') as Row[]).map((s) => ({target_id: s.id, quote: '우주복을 입은 사람', source_id: null, source_quote: null}))}], issues: [], for_human: [],
    };
    default: throw new Error(`모르는 일 ${task}`);
  }
}

/** 말로 만드는 템플릿의 값. 검사에서 칸 하나만 바꿔 쓴다 */
export const LOOK_ALL = {place: 'bc', font: 'pretendard', size: 100, color: '#FFFFFF', outline_color: '#10131C', outline_size: 100, back: 'band', back_color: '#10131C', back_opacity: 80, back_pad: 14, back_round: 8, line_side: 'under', line_color: '#F4D35E', line_thick: 7, mark_numbers: false, mark_color: '#F4D35E', move: 'in', power: 100, scene_transition: 'cut', section_transition: 'cut', transition_seconds: 0.5, tone: 'film', grain: true, credit: true};
export const THREE = [
  {name: '검은 띠 신문', why: '신문 활자처럼 바탕체와 흑백을 골랐습니다.', all: {...LOOK_ALL, font: 'batang', tone: 'mono', move: 'down'}, pace: 4.5},
  {name: '오려 붙인 기사', why: '누런 종이처럼 따뜻한 색에 상자 자막을 놓았습니다.', all: {...LOOK_ALL, place: 'bl', back: 'box', back_color: '#FFFFFF', color: '#1A1D21', font: 'batang', tone: 'warm', move: 'none'}, pace: 3.2},
  {name: '속보 화면', why: '빠르게 바뀌는 또렷한 화면입니다.', all: {...LOOK_ALL, place: 'tl', back: 'shadow', tone: 'none', move: 'pan', section_transition: 'fade'}, pace: 2.4},
];
export const TUBE = {
  look: {place: 'bc', back: 'band', back_color: '#101010', back_opacity: 80, color: '#FFFFFF', size: 'large', font: 'unknown', tone: 'warm', grain: 'unknown', pace: 2.4, move: 'in', scene_transition: 'cut', section_transition: 'fade'},
  seen: [{field: 'place', at: ['00:04', '01:10']}, {field: 'pace', at: ['00:10', '99:00', '첫 장면']}],
  lessons: [{part: 'opening', text: '이상한 물건 하나를 보여 주고 질문으로 시작합니다.'}, {part: 'structure', text: '답을 끝까지 미루고 구간마다 작은 실마리를 줍니다.'}, {part: 'pace', text: '설명할 때는 천천히, 사건이 벌어지면 화면을 빨리 바꿉니다.'}, {part: 'voice', text: '짧은 문장으로 옆 사람에게 말하듯 이야기합니다.'}],
  problem: null,
};
function templateAnswer(input: string) {
  // 고치는 요청이면 크기만 바꾼다
  if (!input.includes('<now>')) return {options: THREE, cannot: input.includes('손글씨') ? '손글씨 글꼴은 없습니다. 바탕체로 대신했습니다.' : null};
  const now = JSON.parse(/<now>\n([\s\S]*?)\n<\/now>/.exec(input)![1]!);
  return {options: [{name: '고친 후보', why: '자막을 키웠습니다.', all: {...now.all, size: 120}, pace: now.pace}], cannot: null};
}

/**
 * 건강, 돈, 법, 정치를 조언하는 주제인지 글자로 본다. 막지 않고 한 줄로 알리기만 한다.
 * 유튜브가 제한한다고 적은 것은 전문가인 척하는 AI 인물이 이 주제를 조언하는 채널이다 (docs/37 4장). 그래서 낱말만 보지 않고,
 * 지금 사람이 따라 할 만한 조언인지를 본다. 조선의 법이나 로마의 정치 같은 이야기에는 뜨지 않는다.
 */
export type Field = 'health' | 'money' | 'law' | 'politics';
export const FIELD_NAMES: Record<Field, string> = {health: '건강', money: '돈', law: '법', politics: '정치'};
/** strong은 그 말만으로 조언에 가까운 것, weak는 조언하는 말과 함께 있을 때만 세는 것이다 */
const WORDS: Record<Field, {strong: RegExp; weak: RegExp}> = {
  health: {strong: /다이어트|영양제|건강\s*기능\s*식품|건강\s*관리|복용|혈압|혈당|당뇨|고혈압|콜레스테롤|불면증|우울증|탈모|자가\s*진단|(?:치매|암|질병|감기)\s*예방|간헐적\s*단식|민간요법/, weak: /건강(?!한\s)|질병|질환|증상|통증|면역|수면|비만|치료|약물|의약품|백신/},
  money: {strong: /재테크|절세|주식\s*(?:투자|종목|매매)|코인\s*(?:투자|매매)|비트코인|부동산\s*투자|갭투자|연금\s*저축|청약|종잣돈|목돈|대출|배당주|ETF/i, weak: /투자|주식|저축|연금|금리|부동산|보험|세금|환율|돈(?=\s|을|이|$)/},
  law: {strong: /전세\s*사기|내용\s*증명|합의금|위자료|이혼\s*(?:소송|절차)|상속\s*(?:분쟁|포기|절차|받)|고소\s*(?:하는|방법|당)|소송\s*(?:하는|방법|절차)|법률\s*상담|개인\s*회생/, weak: /소송|고소|상속|이혼|계약서|법률|처벌|보증금|임대차|저작권/},
  politics: {strong: /(?:대선|총선|지방\s*선거|대통령\s*선거)\s*(?:후보|공약|전망|결과)|지지율|여야|탄핵\s*(?:심판|찬성|반대)|투표\s*(?:해야|할)|국회의원\s*(?:후보|평가)/, weak: /대통령|국회|정당|정치인|정치권|선거|정부\s*정책|정책/},
};
const ADVICE = /하는\s*법|하는\s*방법|받는\s*(?:법|방법)|막는\s*(?:법|방법)|줄이는|늘리는|낮추는|높이는|버는|모으는|고르는\s*(?:법|방법)|해야\s*(?:할|하는|합니다|한다)|하면\s*안|추천|꿀팁|주의할|조심할|예방|효과적|좋은\s*(?:음식|습관|운동|방법|종목)|나쁜\s*(?:음식|습관)|알아야\s*할|대처|비교해|누구를\s*(?:뽑|찍)|찍어야|평가|전망/;
/** 지난 시대의 이야기 */
const PAST = /조선|고려|신라|백제|고구려|로마|고대|중세|근대|왕조|제국|황제|\d{1,2}세기|(?:1[0-8]\d\d|19[0-8]\d)년|시대의/;

/** 알릴 분야. 없으면 null. 여럿이면 앞의 하나만 말한다 */
export function cautionOf(...texts: (string | null | undefined)[]): Field | null {
  const text = texts.filter(Boolean).join('\n');
  if (!text.trim()) return null;
  const advice = ADVICE.test(text), past = PAST.test(text);
  return (Object.keys(WORDS) as Field[]).find((f) => (WORDS[f].strong.test(text) && (!past || advice)) || (advice && !past && WORDS[f].weak.test(text))) ?? null;
}

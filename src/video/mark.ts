/** 자막에서 색을 바꿀 낱말. 숫자는 뒤에 붙은 단위까지("1889년", "약 7천 톤"의 "7천 톤"), 우리말로 센 횟수와 시간("두 시간", "다섯 번")도 함께 본다 */
const UNIT = '(?:년|월|일|시간|시|분|초|번|차례|개월|개|명|사람|미터|킬로미터|센티미터|킬로그램|톤|달러|원|유로|프랑|파운드|퍼센트|도|배|살|세기|세|층|장|척|마리|주|곳|가지|대|권|위|회|km|cm|m|kg|t|%|℃)';
const NUMBER = new RegExp(`\\d(?:[\\d.,:]*\\d)?(?:\\s?[십백천만억조]+)?(?:\\s?${UNIT})?|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|수십|수백|수천)\\s(?:시간|번|차례|개|명|사람|달|해|살|배|마리|가지|곳)(?![짓])`, 'g');

export type Piece = {text: string; on: boolean};
export function piecesOf(line: string, numbers: boolean, words: string[]): Piece[] {
  const on = new Array<boolean>(line.length).fill(false), paint = (from: number, length: number) => on.fill(true, from, from + length);
  if (numbers) for (const m of line.matchAll(NUMBER)) paint(m.index, m[0].length);
  for (const word of words) for (let at = line.indexOf(word); at >= 0 && word; at = line.indexOf(word, at + word.length)) paint(at, word.length);
  const out: Piece[] = [];
  for (let i = 0; i < line.length; i++) { const last = out.at(-1); if (last?.on === on[i]) last!.text += line[i]; else out.push({text: line[i]!, on: on[i]!}); }
  return out;
}

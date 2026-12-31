import {randomBytes} from 'node:crypto';

/**
 * AI에게 보내는 글을 만든다. 이름마다 태그로 감싼다.
 * material은 남의 글이 섞일 수 있는 칸이다. 태그에 매번 바뀌는 번호를 붙여 안에서 태그를 흉내 내 닫지 못하게 한다.
 */
export function message(given: Record<string, unknown>, material: Record<string, unknown>, todo: string): string {
  const nonce = randomBytes(4).toString('hex');
  const body = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  const wrap = (all: Record<string, unknown>, end: string) =>
    Object.entries(all).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<${k}${end}>\n${body(v)}\n</${k}${end}>`);
  return [...wrap(material, `-material-${nonce}`), ...wrap(given, ''), todo].join('\n\n');
}

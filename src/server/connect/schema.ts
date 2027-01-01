import {z} from 'zod';
import type {Maker} from '../../models.ts';

/**
 * zod 양식을 회사마다 받는 모양으로 바꾼다. Claude 구독에는 쓰지 않는다. 그쪽은 지금까지 시험한 양식을 그대로 보낸다.
 * 여기서 뺀 제한(개수, 범위)은 설명 글로 남기고, 답이 오면 zod가 다시 본다.
 */

type Node = Record<string, unknown>;
/** Claude API는 개수와 범위의 제한이 있으면 요청을 거절한다. 직접 입력한 곳은 무엇을 받는지 몰라 같이 뺀다 */
const PLAIN: readonly Maker[] = ['anthropic', 'custom'];
const LIMITS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'format'];

export function schemaFor(maker: Exclude<Maker, 'claude'>, form: z.ZodType): Node {
  const {$schema: _, ...schema} = z.toJSONSchema(form, {target: 'draft-07'});
  return convert(schema, PLAIN.includes(maker));
}
function convert(node: Node, plain: boolean): Node {
  const out: Node = {}, dropped: string[] = [];
  for (const [name, value] of Object.entries(node)) {
    if (name === 'properties') out[name] = Object.fromEntries(Object.entries(value as Record<string, Node>).map(([k, v]) => [k, convert(v, plain)]));
    // 셋 다 oneOf를 받지 않거나 anyOf로 다룬다. 우리 갈래는 kind로 나뉘어 뜻이 같다
    else if (name === 'oneOf' || name === 'anyOf') out.anyOf = (value as Node[]).map((v) => convert(v, plain));
    else if (name === 'items') out[name] = convert(value as Node, plain);
    // 칸이 없던 때의 파일을 읽으려고 둔 기본값이다. AI는 늘 채우고, 받지 않는 회사도 있다
    else if (name === 'default') continue;
    else if (name === 'const') out.enum = [value];
    else if (plain && LIMITS.includes(name)) dropped.push(`${name} ${String(value)}`);
    else out[name] = value;
  }
  if (dropped.length) out.description = [out.description, dropped.join(', ')].filter(Boolean).join('. ');
  // anyOf 옆에는 type을 두지 못한다
  if (out.anyOf) delete out.type;
  return out;
}

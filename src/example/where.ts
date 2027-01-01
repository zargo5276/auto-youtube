import path from 'node:path';
import {ROOT} from '../server/account.ts';

export {EXAMPLE_ID} from './id.ts';
/** 자료와 대본. 시험도 함께 쓴다 */
export const SAMPLE = path.join(ROOT, 'samples/space-sandwich');
/** 더빙과 완성 영상처럼 만들어 낸 것 */
export const MADE = path.join(import.meta.dirname, 'made');

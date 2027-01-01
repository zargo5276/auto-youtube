import {loadFont} from '@remotion/fonts';
import type {Look} from '../schema.ts';
import batang from './fonts/GowunBatang-Bold.woff2';
import dodum from './fonts/GowunDodum-Regular.woff2';
import bold from './fonts/Pretendard-Bold.woff2';
import regular from './fonts/Pretendard-Regular.woff2';
import semiBold from './fonts/Pretendard-SemiBold.woff2';

type Font = Look['caption']['font'];
const BASE = [['Pretendard', '400', regular], ['Pretendard', '600', semiBold], ['Pretendard', '700', bold]] as const, MORE: Record<Font, readonly (readonly [family: string, weight: string, url: string])[]> = {pretendard: [], batang: [['Gowun Batang', '700', batang]], dodum: [['Gowun Dodum', '400', dodum]]};
/** 영상에 쓰는 글꼴. 다 읽은 뒤에 그려야 자막의 폭이 맞다. 자막 글꼴은 고른 것만 읽는다 */
export const loadFonts = (font: Font) => Promise.all([...BASE, ...MORE[font]].map(([family, weight, url]) => loadFont({family, url, weight})));

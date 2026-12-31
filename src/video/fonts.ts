import {loadFont} from '@remotion/fonts';
import serif from './fonts/NotoSerifKR-Bold.otf';
import bold from './fonts/Pretendard-Bold.woff2';
import regular from './fonts/Pretendard-Regular.woff2';
import semiBold from './fonts/Pretendard-SemiBold.woff2';

/** 영상에 쓰는 글꼴. 다 읽은 뒤에 그려야 자막의 폭이 맞다 */
export const loadFonts = () => Promise.all(([['Pretendard', '400', regular], ['Pretendard', '600', semiBold], ['Pretendard', '700', bold], ['Noto Serif KR', '700', serif]] as const).map(([family, weight, url]) => loadFont({family, url, weight})));

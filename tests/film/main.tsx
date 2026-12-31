import {Thumbnail} from '@remotion/player';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {Film, type FilmProps} from '../../src/video/Film.tsx';
import {FPS, SIZE} from '../../src/video/input.ts';
import {framesToCheck} from '../../src/video/layout.ts';
import {textsOf} from '../../src/video/LayoutProbe.tsx';
import {measureWith} from '../../src/video/measure.ts';
import {captionsOf} from '../../src/video/timeline.ts';
import '../../src/web/tokens.css';

/** 틀(Film)의 한 장을 원래 크기로 그리고 글자의 자리를 돌려준다 */
const root = createRoot(document.getElementById('root')!);
let props: FilmProps;
Object.assign(window, {
  ready: Promise.all(['600 10px Pretendard', '700 10px Pretendard', '700 10px "Noto Serif KR"'].map((f) => document.fonts.load(f, '가a'))),
  /** 넘길 것이 커서(지도) 한 번만 받는다. 글자를 잴 장의 번호를 돌려준다 */
  open(next: FilmProps) {
    props = next;
    const {timeline, channel: {caption, font}} = props;
    return framesToCheck(timeline, captionsOf(timeline, caption, measureWith(font.family, font.weight)));
  },
  async draw(frame: number) {
    const {width, height} = SIZE[props.orientation];
    flushSync(() => root.render(<Thumbnail key={Math.random()} component={Film} inputProps={props} compositionWidth={width} compositionHeight={height} durationInFrames={props.timeline.frames} fps={FPS} frameToDisplay={frame} style={{width, height, position: 'absolute', left: 0, top: 0}} />));
    // 미리보기는 자리를 잡은 뒤에 한 번 더 그린다
    for (let i = 0; i < 400 && !document.querySelector('[data-text=caption]')?.checkVisibility({opacityProperty: true, visibilityProperty: true}); i++) await new Promise((done) => setTimeout(done, 5));
    return textsOf(document.body);
  },
});

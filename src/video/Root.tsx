import {Composition} from 'remotion';
import {Film, type FilmProps} from './Film.tsx';
import {Font} from '../schema.ts';
import {loadFonts} from './fonts.ts';
import {FPS, SIZE} from './input.ts';

/** 예비 방식은 그리기 전에 글꼴을 모두 읽어 둔다 */
for (const font of Font.options) void loadFonts(font);

export const Root = () => (
  <Composition
    id="film"
    component={Film}
    fps={FPS}
    {...SIZE.landscape}
    durationInFrames={1}
    defaultProps={{} as FilmProps}
    calculateMetadata={({props}) => ({...SIZE[props.orientation], durationInFrames: props.timeline.frames})}
  />
);

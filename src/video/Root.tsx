import {Composition} from 'remotion';
import {Film, type FilmProps} from './Film.tsx';
import {loadFonts} from './fonts.ts';
import {FPS, SIZE} from './input.ts';

void loadFonts();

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

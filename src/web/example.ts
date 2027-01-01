import film from './sample/sandwich.mp4';
import poster from './sample/sandwich.jpg';
import {STARTS} from './sample/sandwich.ts';

/** 예시 영상 "우주로 간 샌드위치". samples/space-sandwich를 이 프로그램으로 만든 것이고, 근거와 출처는 그 영상의 자료에서 옮겼다 */
export {film, poster};
export const END = STARTS.at(-1)!;

const PICTURES = import.meta.glob<string>('./sample/sandwich-*.jpg', {eager: true, import: 'default'});
/** 대사와 근거의 *별표* 안은 서로 견주어 볼 곳이다. 화면에서 밑줄을 긋는다 */
const SCENES: readonly (readonly [say: string, why: string, source: string, shown: string])[] = [
  ['발사 *두 시간 전*, 존 영이 스테이크를 먹습니다.', '발사 약 *두 시간 전*에 나온 스테이크 아침', 'NASA Image and Video Library', '사진, NASA S65-20428'],
  ['그런데 이 사람, *주머니*에 샌드위치를 하나 챙겼어요.', '발사대로 가면서 우주복 *주머니*에 넣었다', 'NASA History', '상상해서 그린 그림'],
  ['동료 그리섬이 이런 우주 음식에 *질려 있었거든요*.', '그리섬이 훈련 때 먹던 음식에 *싫증을 냈다*', 'NASA History', '사진, NASA S65-10971'],
  ['샌드위치는 *다른 동료*가 식당에서 사다 줬고요.', '예비 조 선장 *월리 시라*가 샀다', 'NASA History', '사진, NASA S65-20431. 발사 날 대기실이고 샌드위치를 사는 모습은 아닙니다'],
  ['발사장 근처, *바닷가 마을의 식당*이었죠.', '*코코아비치의 식당*에서 준비했다', 'Smithsonian', '지도, Natural Earth'],
  ['그렇게 로켓은 빵까지 싣고 *떠오릅니다*.', '1965년 3월 23일 *19번 발사대에서 발사*', 'NASA, Gemini III', '영상 클립, NASA HD 049'],
  ['*두 시간쯤 뒤*, 영이 그걸 꺼내 건넵니다.', '비행 *두 시간이 거의 됐을 때* 꺼내 선장에게 권했다', 'NASA History', '사진, NASA S65-19228. 비행 중이 아니라 발사 직전의 모습입니다'],
  ['그리섬이 한 입 베어 물자, 아이고, 빵이 *부스러집니다*.', '한 입 먹자 호밀빵이 *부스러졌다*', 'NASA History', '상상해서 그린 그림'],
  ['먹다 만 빵은 *금세* 다시 주머니로 들어갔고요.', '이야기하고 먹은 시간은 *약 30초*', 'NASA History', '숫자, 프로그램이 그림'],
  ['그런데 돌아와 보니, 의회가 *단단히 화가 났습니다*.', '돌아온 뒤 의회와 NASA 국장의 *화를 샀다*', 'NASA History', '사진, NASA S65-18713'],
  ['결국 다음 비행부터는, 가져갈 *물건 목록*을 내야 했죠.', '제미니 4호부터 *물건 목록*을 내야 했다', 'NASA History', '원문 한 대목, NASA History'],
  ['그래도 *정식 징계*는 없었어요.', '*정식 징계*를 받지 않았다', 'NASA History', '영상 클립, NASA HD 049'],
  ['영은 그 뒤로도, *다섯 번이나 더* 우주에 갑니다.', '처음으로 *여섯 번* 우주에 간 사람이다', 'NASA History', '영상 클립, NASA HD 049'],
];
export const EXAMPLE = SCENES.map(([say, why, source, shown], i) => ({say, why, source, shown, from: STARTS[i]!, seconds: STARTS[i + 1]! - STARTS[i]!, picture: PICTURES[`./sample/sandwich-${String(i + 1).padStart(2, '0')}.jpg`]!}));
export const plain = (text: string) => text.replaceAll('*', '');

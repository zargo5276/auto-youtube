import film from './sample/sandwich.mp4';
import poster from './sample/sandwich.jpg';
import {STARTS} from './sample/sandwich.ts';

/** 예시 영상 "우주로 간 샌드위치". samples/space-sandwich를 이 프로그램으로 만든 것이고, 근거와 출처는 그 영상의 자료에서 옮겼다 */
export {film, poster};
export const END = STARTS.at(-1)!;

const PICTURES = import.meta.glob<string>('./sample/sandwich-*.jpg', {eager: true, import: 'default'});
/** 대사와 근거의 *별표* 안은 서로 견주어 볼 곳이다. 화면에서 형광펜으로 칠한다 */
const SCENES: readonly (readonly [say: string, why: string, quote: string, source: string, shown: string])[] = [
  ['발사 *두 시간 전*, 존 영이 스테이크를 먹습니다.', '제미니-타이탄 3호의 조종사 존 W. 영이 스테이크 아침 식사를 하는 모습. 발사를 *약 두 시간 앞두고* 나왔다.', 'Astronaut John W. Young (center), pilot of the Gemini-Titan 3 flight, is shown during a steak breakfast which he was served *about two hours prior* to the 9:24 a.m. (EST) GT-3 launch.', 'NASA Image and Video Library', '발사 날 아침의 존 영, NASA S65-20428'],
  ['그런데 이 사람, *주머니*에 샌드위치를 하나 챙겼어요.', '영은 발사대로 나가면서 그것을 여압복 *주머니*에 넣었다.', 'Schirra purchased the sandwich for Young, and as he headed out to the launchpad, Young put it in the *pocket* of his pressure suit.', 'NASA History', '주머니 속 샌드위치, 상상해서 그린 그림'],
  ['동료 그리섬이 이런 우주 음식에 *질려 있었거든요*.', '선장 그리섬이 임무에 대비해 연습하며 먹던 음식에 *“싫증”을 냈을 때*였다.', 'Young hatched the idea during training, when his commander, Virgil I. “Gus” Grissom *grew “bored”* with the food they practiced with for the mission.', 'NASA History', '제미니 3호의 우주 음식, NASA S65-10971'],
  ['샌드위치는 *다른 동료*가 식당에서 사다 줬고요.', '영은 동료 우주비행사이자 예비 조 선장인 *월리 시라*에게 하나 사다 달라고 했다.', 'Young had *fellow astronaut* and backup command pilot Walter M. “Wally” *Schirra* pick one up.', 'NASA History', '대기실의 시라와 그리섬, NASA S65-20431. 발사 날 대기실이고, 샌드위치를 사는 모습은 아닙니다'],
  ['발사장 근처, *바닷가 마을의 식당*이었죠.', '시라는 *코코아비치의 한 식당*에서 그것을 준비하게 했다.', '…astronaut Wally Schirra, who had it prepared at *a restaurant in Cocoa Beach* before Gemini 3 launched.', 'Smithsonian', '플로리다의 코코아비치, 지도 자료 Natural Earth'],
  ['그렇게 로켓은 빵까지 싣고 *떠오릅니다*.', '제미니 3호는 1965년 3월 23일 19번 발사 단지에서 *발사되었다*.', 'Gemini III *was launched* from Complex 19 on Mar. 23, 1965, at 9:24 a.m. EST', 'NASA, Gemini III', '제미니 3호 발사, NASA HD 049'],
  ['*두 시간쯤 뒤*, 영이 그걸 꺼내 건넵니다.', '비행을 시작한 지 *거의 두 시간이 되어*, 영은 우주복에서 샌드위치를 꺼내 선장에게 권했다.', '*Nearly two hours into the flight*, as Young started his food and waste evaluation, he pulled out the sandwich from his suit and offered it to his commander.', 'NASA History', '발사 직전, 창 너머의 존 영, NASA S65-19228. 비행 중이 아니라 발사 직전의 모습입니다'],
  ['그리섬이 한 입 베어 물자, 아이고, 빵이 *부스러집니다*.', '그리섬은 한 입 베어 물었지만 호밀빵이 *부스러지는* 것을 알았다.', 'Grissom took a bite but found the rye *crumbled* so he placed the sandwich in his suit pocket…', 'NASA History', '떠다니는 빵 부스러기, 상상해서 그린 그림'],
  ['먹다 만 빵은 *금세* 다시 주머니로 들어갔고요.', '샌드위치를 두고 나눈 대화와 먹은 시간은 *겨우 30초쯤*이었다.', 'The conversation about and the consumption of the sandwich, which lasted *only about 30 seconds*…', 'NASA History', '30초와 전체 비행 시간, NASA History, NASA Gemini III'],
  ['그런데 돌아와 보니, 의회가 *단단히 화가 났습니다*.', '의회는 *특히 화가 났고*, 1966년 예산 청문회에서 이 일을 지도부에 따졌다.', 'Congress was *particularly upset* and brought the matter to leadership’s attention at hearings about NASA’s 1966 budget.', 'NASA History', '돌아온 두 사람과 우주선, NASA S65-18713'],
  ['결국 다음 비행부터는, 가져갈 *물건 목록*을 내야 했죠.', '제미니 4호부터 승무원들은 임무에 가져가려는 *물건의 목록*을 내야 했다.', 'Starting with Gemini IV, flight crews had to present *a list of items* they planned to take on their missions.', 'NASA History', 'NASA 역사 글의 한 대목, NASA History'],
  ['그래도 *정식 징계*는 없었어요.', '영은 이 일로 *정식 징계를 받은 적은 없지만*, 의회가 불만스러워한다는 것은 전해 들었다.', 'Young *never received a formal reprimand* for the incident but was made aware of Congress’s frustration.', 'NASA History', '백악관 행사, NASA HD 049'],
  ['영은 그 뒤로도, *다섯 번이나 더* 우주에 갑니다.', '그는 우주에 *여섯 번* 간 첫 우주비행사였다.', 'He was the first astronaut to fly to space *six times*…', 'NASA History', '뉴욕 환영 행사의 존 영, NASA HD 049'],
];
export const EXAMPLE = SCENES.map(([say, why, quote, source, shown], i) => ({say, why, quote, source, shown, from: STARTS[i]!, seconds: STARTS[i + 1]! - STARTS[i]!, picture: PICTURES[`./sample/sandwich-${String(i + 1).padStart(2, '0')}.jpg`]!}));
export const plain = (text: string) => text.replaceAll('*', '');

import {LIMITS} from './look.ts';
import type {FilmFile, Measured, MyVoice, Voice} from './schema.ts';

/** 내 목소리의 녹음을 안내하고 판정하는 규칙. 화면과 서버가 함께 쓴다 (docs/09 4~5장) */

/** 읽을 대본. 새로 지은 이야기이고 인물과 숫자도 지어냈다 */
export const SCRIPTS: Record<'one' | 'three', {name: string; paragraphs: string[]}> = {
  one: {name: '1분 대본', paragraphs: [
    '아침 일곱 시 삼십 분, 골목 끝 빵집에 불이 켜집니다. 주인은 가장 먼저 창문을 열고, 어제 남은 빵의 개수를 셉니다. 모두 열두 개. 지난주보다 다섯 개가 줄었습니다. 무엇이 달라진 걸까요?',
    '비결은 새로운 빵이 아니었습니다. 진열대의 순서였습니다. 주인은 손님이 문을 열고 들어와 처음 보는 자리에, 가장 평범한 식빵을 놓았습니다. 그러자 사람들은 고민을 덜 하고, 더 빨리 골랐습니다.',
    '결과는 숫자로 나타났습니다. 한 사람이 빵을 고르는 시간은 사십 초에서 이십오 초로 짧아졌고, 아침 손님은 하루 평균 여덟 명이 늘었습니다.',
    '우리는 흔히 선택지가 많을수록 좋다고 생각합니다. 정말 그럴까요? 작은 빵집의 아침은 조금 다른 이야기를 들려줍니다. 때로는 더하는 것보다, 자리를 바꾸는 것이 큰 차이를 만듭니다.',
  ]},
  three: {name: '3분 대본', paragraphs: [
    '여러분은 하루에 몇 번이나 시계를 보시나요? 열 번? 아니면 쉰 번? 정확히 세어 본 사람은 많지 않을 겁니다. 그런데 여기, 한 달 동안 그 횟수를 빠짐없이 적은 사람이 있습니다. 서른여덟 살의 회사원, 민수 씨입니다.',
    '시작은 단순했습니다. 늘 시간이 모자란다고 느꼈기 때문입니다. 민수 씨는 작은 수첩을 하나 샀습니다. 값은 삼천오백 원. 시계를 볼 때마다 줄을 하나씩 그었습니다. 첫날 밤, 줄을 세어 보고 깜짝 놀랐습니다. 모두 일흔두 개였습니다. 깨어 있는 시간을 열여섯 시간으로 잡으면, 십삼 분에 한 번꼴로 시계를 본 셈입니다.',
    '더 이상한 것은 그다음이었습니다. 바쁜 날보다 한가한 날에 시계를 더 자주 본 것입니다. 왜 그랬을까요? 할 일이 많을 때는 일에 빠져 시간을 잊었습니다. 하지만 기다릴 때는 달랐습니다. 버스를 기다릴 때, 회의가 끝나기를 기다릴 때, 그의 눈은 자꾸 시계로 향했습니다. 시계를 본다고 버스가 빨리 오는 것도 아닌데 말입니다.',
    '둘째 주에는 규칙을 하나 만들었습니다. 시계를 보고 싶을 때, 먼저 창밖을 보기로 한 것입니다. 처음 사흘은 쉽지 않았습니다. 손이 저절로 휴대폰으로 갔으니까요. 그래도 멈추지 않았습니다. 넷째 날부터는 창밖의 나무가 눈에 들어왔습니다. 잎의 색이 조금씩 달라지고 있었습니다. 삼 년 동안 매일 지나다닌 길이었지만, 그 나무가 거기 있는 줄은 처음 알았습니다.',
    '셋째 주에는 뜻밖의 일도 있었습니다. 동료가 이렇게 물은 것입니다. "요즘 왜 그렇게 여유로워 보여요?" 민수 씨는 웃으며 수첩을 보여 주었습니다. 그날부터 같은 사무실의 두 사람이 함께 줄을 긋기 시작했습니다.',
    '한 달이 지났습니다. 하루 일흔두 번이던 숫자는 스물여섯 번으로 줄었습니다. 절반도 안 되는 횟수입니다. 그렇다면 시간이 늘어났을까요? 물론 아닙니다. 하루는 여전히 스물네 시간이었습니다. 달라진 것은 시간의 길이가 아니라, 시간을 느끼는 방법이었습니다.',
    '민수 씨는 수첩의 마지막 장에 이렇게 적었습니다. "시간이 없었던 게 아니라, 시간만 보고 있었다." 짧은 문장이지만, 한 달의 기록이 담긴 말입니다.',
    '물론 모두가 수첩을 살 필요는 없습니다. 다만 오늘 하루, 시계를 보고 싶은 순간이 오면 잠깐 멈춰 보세요. 그리고 스스로에게 물어보세요. 나는 지금 시간이 궁금한 걸까, 아니면 이 순간을 빨리 넘기고 싶은 걸까? 그 대답 속에, 여러분이 정말 원하는 하루가 숨어 있을지도 모릅니다.',
  ]},
};
const lettersOf = (script: MyVoice['script']) => (script === 'free' ? null : SCRIPTS[script].paragraphs.join('').replace(/\s/g, '').length);

/** 영상을 만들 때의 목소리. 그때를 적지 않은 옛 영상은 지금 고른 목소리로 본다 */
export const voiceIn = (film: Pick<FilmFile, 'voice'> | null, {mine}: Voice) => film?.voice ?? mine?.owner ?? 'basic';
/** 유튜브 설명 끝에 적는 한 줄. 화면과 저장 폴더의 글이 함께 쓴다 */
export const VOICE_NOTE = {basic: '음성은 AI로 만들었습니다.', self: '음성은 제 목소리를 복제한 AI로 만들었습니다.', allowed: '음성은 허락받은 사람의 목소리를 복제한 AI로 만들었습니다.'} as const;

/** good 통과, ok 써도 되지만 다시 녹음하면 더 좋음, bad 다시 녹음해야 회사로 보낼 수 있음, none 재지 못함 */
export type Grade = 'good' | 'ok' | 'bad' | 'none';
export type Check = {id: 'length' | 'loud' | 'peak' | 'clips' | 'noise' | 'rate' | 'script'; name: string; grade: Grade; value: string; /** 통과가 아니면 할 일 */ tip: string | null};

/** [통과, 다시] 문턱과 견준다 */
const above = (value: number, [good, bad]: readonly [number, number]): Grade => (value >= good ? 'good' : value < bad ? 'bad' : 'ok');
const worse = (a: Grade, b: Grade): Grade => (['bad', 'ok', 'none', 'good'] as const).find((g) => g === a || g === b)!;

export function checksOf({measured: m, script}: Pick<MyVoice, 'measured' | 'script'>): Check[] {
  const letters = lettersOf(script), pace = letters && m.spoken > 0 ? letters / m.spoken : null, tip = (grade: Grade, text: string) => (grade === 'good' ? null : text);
  const length = above(m.spoken, LIMITS.voiceLength), loud = m.lufs === null ? 'bad' : worse(above(m.lufs, LIMITS.voiceLoud), m.lufs > LIMITS.voiceLoudest ? 'ok' : 'good'), peak = m.peak === null ? 'bad' : worse(above(m.peak, LIMITS.voicePeak), m.peak > LIMITS.voicePeakMost ? 'ok' : 'good');
  const clips: Grade = m.clips === 0 ? 'good' : m.clips >= LIMITS.voiceClips ? 'bad' : 'ok', noise = m.noise === null ? 'none' : above(m.noise, LIMITS.voiceNoise), rate = above(m.rate, LIMITS.voiceRate), same: Grade = pace === null ? 'none' : pace >= LIMITS.voicePace[0] && pace <= LIMITS.voicePace[1] ? 'good' : 'ok';
  const quiet = '마이크를 조금 더 가까이 두고 다시 녹음해 주세요. 억지로 크게 말하지 않아도 됩니다.', close = '한 뼘 더 떨어지거나 마이크의 입력 크기를 낮춰 주세요.';
  return [
    {id: 'length', name: '말한 길이', grade: length, value: `${Math.round(m.spoken)}초`, tip: tip(length, length === 'bad' ? `${LIMITS.voiceLength[1]}초보다 길게 말해야 합니다.` : `쉰 시간을 빼고 ${LIMITS.voiceLength[0]}초 이상이면 더 좋습니다.`)},
    {id: 'loud', name: '목소리 크기', grade: loud, value: m.lufs === null ? '소리 없음' : loud === 'good' ? '알맞음' : m.lufs > LIMITS.voiceLoudest ? '조금 큼' : loud === 'bad' ? '너무 작음' : '조금 작음', tip: tip(loud, m.lufs !== null && m.lufs > LIMITS.voiceLoudest ? close : quiet)},
    {id: 'peak', name: '가장 큰 소리', grade: peak, value: m.peak === null ? '소리 없음' : `${m.peak.toFixed(1).replace('-0.0', '0.0')}dB`, tip: tip(peak, m.peak !== null && m.peak > LIMITS.voicePeakMost ? close : quiet)},
    {id: 'clips', name: '찢어진 소리', grade: clips, value: m.clips ? `${m.clips}곳` : '없음', tip: tip(clips, close)},
    {id: 'noise', name: '주변 소음', grade: noise, value: noise === 'none' ? '확인 못 함' : noise === 'good' ? '조용함' : noise === 'ok' ? '조금 있음' : '많음', tip: tip(noise, '선풍기와 에어컨을 끄고 노트북에서 떨어져 다시 녹음해 주세요.')},
    {id: 'rate', name: '녹음 품질', grade: rate, value: `${(m.rate / 1000).toFixed(1).replace('.0', '')}kHz`, tip: tip(rate, '메신저로 보낸 파일은 음질이 낮아집니다. 녹음한 원본을 올려 주세요.')},
    {id: 'script', name: '대본을 읽은 길이', grade: same, value: same === 'none' ? '대본 없이 녹음' : same === 'good' ? '알맞음' : pace! > LIMITS.voicePace[1] ? '대본보다 짧음' : '대본보다 긺', tip: same === 'ok' ? '빠뜨리거나 여러 번 읽은 곳이 없는지 들어 보세요.' : null},
  ];
}
export const worst = (checks: Check[]): Grade => checks.reduce<Grade>((g, c) => worse(g, c.grade === 'none' ? 'good' : c.grade), 'good');

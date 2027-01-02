import {useEffect} from 'react';
import {FPS} from '../video/input.ts';
import type {Control} from './player.tsx';
import {Button, Dialog} from './ui.tsx';
import css from './keys.module.css';

/** 누르고 있으면 이어서 움직이는 것 */
const GOES = /^(Arrow|Key[JL]$|Comma$|Period$)/;
/** 경계나 재생 위치처럼 방향키를 쓰는 조절 막대에서도 되는 것 */
const FREE = /^(Key[JKL]|Comma|Period)$/;
/** 단축키. 글을 쓰거나 창이 열려 있을 때는 동작하지 않는다. 이름은 자판의 자리(e.code)라 한글 상태에서도 같다 */
export function useKeys(keys: Partial<Record<string, () => void>>) {
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement, code = e.code.replace(/^Numpad(?=\d|Enter)/, (m) => (e.code === 'NumpadEnter' ? '' : m.replace('Numpad', 'Digit'))), run = keys[code];
      if (!run || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || document.querySelector('dialog[open]') || at.closest('input:not([type=checkbox]), textarea, select, [contenteditable]') || (!FREE.test(code) && at.closest('[role=slider]'))) return;
      // 체크박스에서는 Space가 그것을 켜고 끈다
      if (code === 'Space' && at.closest('input, [role=checkbox], [role=radio], [role=switch]')) return;
      // Tab으로 옮겨 간 버튼에서는 Enter와 Space가 그 버튼을 누른다. 마우스로 누른 뒤에는 단축키다
      if (['Enter', 'Space'].includes(code) && at.closest('button, a, summary')?.matches(':focus-visible')) return;
      e.preventDefault();
      if (!e.repeat || GOES.test(code)) run();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });
}

/** 재생이 있는 화면의 단축키. 유튜브와 같은 자리에 둔다. 한 프레임을 옮길 때는 먼저 멈춘다 */
const JUMP = 5;
export function usePlayKeys(control: Control, more: Partial<Record<string, () => void>> = {}) {
  const go = (by: number) => control.seek(Math.max(0, control.now() + by));
  // 프레임의 경계에서 앞 화면이 나오지 않게 아주 조금 안쪽으로 간다
  const frame = (by: number) => { control.pause(); control.seek(Math.max(0, Math.floor(control.now() * FPS + 0.1) + by + 0.01) / FPS); };
  useKeys({Space: control.toggle, KeyK: control.toggle, KeyJ: () => go(-JUMP), KeyL: () => go(JUMP), Comma: () => frame(-1), Period: () => frame(1), ...more});
}

const LIST: [string, string[]][] = [['재생, 일시 정지', ['Space', 'K']], [`${JUMP}초 뒤로, ${JUMP}초 앞으로`, ['J', 'L']], ['한 프레임 뒤로, 앞으로', [',', '.']], ['이전 장면, 다음 장면', ['←', '→']], ['후보 선택', ['1', '2', '3']], ['확인 완료, 다음 장면', ['Enter']], ['전체 장면으로', ['Esc']], ['미리보기에서 수정할 장면 표시', ['X']], ['되돌리기, 다시 실행', ['Ctrl+Z', 'Ctrl+Y']]];
export const KeysDialog = ({onClose}: {onClose: () => void}) => (
  <Dialog title="단축키" onClose={onClose} foot={<Button look="primary" onClick={onClose}>닫기</Button>}>
    <table className={css.list}><tbody>{LIST.map(([name, keys]) => <tr key={name}><td>{name}</td><td>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</td></tr>)}</tbody></table>
    <p style={{marginTop: 12}}>글을 입력하는 동안에는 단축키가 동작하지 않습니다.</p>
  </Dialog>
);

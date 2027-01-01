import {useEffect} from 'react';
import {Button, Dialog} from './ui.tsx';
import css from './keys.module.css';

/** 단축키. 글을 쓰거나 창이 열려 있을 때는 동작하지 않는다. 이름은 자판의 자리(e.code)라 한글 상태에서도 같다 */
export function useKeys(keys: Partial<Record<string, () => void>>) {
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement, code = e.code.replace(/^Numpad(?=\d|Enter)/, (m) => (e.code === 'NumpadEnter' ? '' : m.replace('Numpad', 'Digit'))), run = keys[code];
      if (!run || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || document.querySelector('dialog[open]') || at.closest('input:not([type=checkbox]), textarea, select, [contenteditable], [role=slider]')) return;
      // Tab으로 옮겨 간 버튼에서는 Enter와 Space가 그 버튼을 누른다. 마우스로 누른 뒤에는 단축키다
      if (['Enter', 'Space'].includes(code) && at.closest('button, a, summary')?.matches(':focus-visible')) return;
      e.preventDefault();
      if (!e.repeat || code.startsWith('Arrow')) run();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });
}

const LIST: [string, string[]][] = [['재생, 일시 정지', ['Space']], ['이전 장면, 다음 장면', ['←', '→']], ['후보 선택', ['1', '2', '3']], ['확인 완료, 다음 장면', ['Enter']], ['전체 장면으로', ['Esc']], ['미리보기에서 수정할 장면 표시', ['X']], ['되돌리기, 다시 실행', ['Ctrl+Z', 'Ctrl+Y']]];
export const KeysDialog = ({onClose}: {onClose: () => void}) => (
  <Dialog title="단축키" onClose={onClose} foot={<Button look="primary" onClick={onClose}>닫기</Button>}>
    <table className={css.list}><tbody>{LIST.map(([name, keys]) => <tr key={name}><td>{name}</td><td>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</td></tr>)}</tbody></table>
    <p style={{marginTop: 12}}>글을 입력하는 동안에는 단축키가 동작하지 않습니다.</p>
  </Dialog>
);

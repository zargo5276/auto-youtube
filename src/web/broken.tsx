import {Component, type ErrorInfo, type ReactNode} from 'react';
import {HERE} from './site.ts';
import {ui, cx} from './ui.tsx';

/** 화면을 그리다 오류가 나면 흰 화면 대신 이것이 보인다. 안쪽(App.tsx)은 화면 하나를, 바깥쪽(main.tsx)은 전체를 맡는다.
 *  고장 난 것의 부품을 쓰지 않게 글과 버튼만 둔다 */
export class Guard extends Component<{/** 이 값이 바뀌면 다시 그려 본다. 다른 화면으로 옮긴 때다 */ at?: string; children: ReactNode}, {broken: boolean; at?: string}> {
  override state = {broken: false, at: this.props.at};
  static getDerivedStateFromError = () => ({broken: true});
  static getDerivedStateFromProps = ({at}: {at?: string}, state: {broken: boolean; at?: string}) => (at === state.at ? null : {broken: false, at});
  // 글의 내용이 섞일 수 있어 서버로 보내지 않고 브라우저의 콘솔에만 남긴다
  override componentDidCatch(error: Error, {componentStack}: ErrorInfo) { console.error('화면 오류', error, componentStack); }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main style={{minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--work)'}}>
        <div role="alert" style={{maxWidth: 520}}>
          <h1>화면을 표시하지 못했습니다</h1>
          <p style={{margin: '12px 0 20px', fontSize: 18}}>저장된 내용은 {HERE}에 그대로 있습니다. 새로고침하면 다시 이어집니다.</p>
          <div style={{display: 'flex', flexWrap: 'wrap', gap: 8}}><button type="button" className={cx(ui.button, ui.primary)} onClick={() => location.reload()}>새로고침</button><a className={ui.button} style={{textDecoration: 'none'}} href="/">내 영상으로 가기</a></div>
        </div>
      </main>
    );
  }
}

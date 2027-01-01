import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';

/** 브라우저와 Node의 fetch가 열지 않는 포트 (fetch.spec.whatwg.org의 port blocking). 윈도가 낮은 번호부터 나눠 주는 PC에서는 빈 포트를 달라고 할 때 이것이 걸릴 수 있다 */
export const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** 브라우저가 열 수 있는 빈 포트에서 듣고 그 번호를 준다 */
export async function listenAnywhere(server: Server, host?: string): Promise<number> {
  for (;;) {
    await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, host, () => { server.off('error', fail); done(); }); });
    const {port} = server.address() as AddressInfo;
    if (!BLOCKED.has(port)) return port;
    await new Promise<void>((done) => server.close(() => done()));
  }
}

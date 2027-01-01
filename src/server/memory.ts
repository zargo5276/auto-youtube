import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 지금 더 쓸 수 있는 메모리(바이트). 상자(컨테이너) 안에서 os.freemem()은 상자를 돌리는 서버 전체의 값이라, 상자의 한도(cgroup)도 함께 본다.
 * 파일을 읽고 써서 잠시 남은 것(inactive_file)은 필요하면 바로 비워지므로 쓴 것으로 세지 않는다.
 */
export function freeMemory(root = '/sys/fs/cgroup', whole = os.freemem()): number {
  if (process.platform === 'win32' && root === '/sys/fs/cgroup') return whole;
  const read = (name: string) => { try { return fs.readFileSync(path.join(root, name), 'utf8').trim(); } catch { return ''; } };
  // 앞이 새 방식(v2), 뒤가 옛 방식(v1)이다
  for (const [most, now, stat, idle] of [['memory.max', 'memory.current', 'memory.stat', 'inactive_file'], ['memory/memory.limit_in_bytes', 'memory/memory.usage_in_bytes', 'memory/memory.stat', 'total_inactive_file']] as const) {
    const limit = Number(read(most) || NaN), used = Number(read(now) || NaN);
    // 한도가 없으면 "max"이거나 아주 큰 수다
    if (!Number.isFinite(limit) || !Number.isFinite(used)) continue;
    const spare = Number(new RegExp(`^${idle} (\\d+)$`, 'm').exec(read(stat))?.[1] ?? 0);
    return Math.max(0, Math.min(whole, limit - Math.max(0, used - spare)));
  }
  return whole;
}

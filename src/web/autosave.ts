import {useEffect, useRef, useState} from 'react';
import {briefStep} from '../brief.ts';
import type {BriefPatch, Project, ProjectPatch} from '../schema.ts';
import {ApiError, client, read, server, setProject, sorry, useJoined, type ProjectData} from './api.ts';

const WAIT = 600;
export type SaveState = 'saved' | 'saving' | 'failed';

/**
 * 고친 칸을 모았다가 저장한다. 저장하기 전의 값은 draft에 있고 화면은 그것을 먼저 보인다.
 * 화면을 떠나거나 창을 닫을 때는 기다리지 않고 바로 보낸다. 저장하면 앞의 값과 새 값을 saved로 알린다(되돌리기).
 */
export function useAutosave(p: string, saved: (back: ProjectPatch, next: ProjectPatch, brief: {back: BriefPatch; next: BriefPatch} | null) => void) {
  const [draft, setDraft] = useState<ProjectPatch>({}), [failed, setFailed] = useState(false), waiting = useRef<ProjectPatch>({}), timer = useRef(0), tell = useRef(saved);
  const joined = useJoined();
  tell.current = saved;

  const flush = useRef(async () => {
    clearTimeout(timer.current);
    const {title, ...rest} = waiting.current, json: ProjectPatch = title === undefined || !title.trim() ? rest : {...rest, title};
    waiting.current = {};
    if (Object.keys(json).length) setFailed(!(await send(json)));
  }).current;
  /** 거절된 칸이 다른 칸의 저장을 막지 않게, 거절되면 칸마다 따로 보낸다 */
  const send = async (json: ProjectPatch): Promise<boolean> => {
    const keys = Object.keys(json) as (keyof ProjectPatch)[], before = client.getQueryData<ProjectData>(['project', p])?.project;
    // 그 사이 또 고치지 않은 칸은 저장한 값을 보인다
    const settle = () => setDraft((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !keys.includes(k as keyof ProjectPatch) || k in waiting.current)));
    try {
      // 창이 닫혀도 요청은 끝까지 간다
      const {project, was} = await read(server.projects[':p'].$patch({param: {p}, json}, {init: {keepalive: true}}));
      await setProject(p, (old) => ({...old, project: project as Project}));
      // 방향을 고르면 서버가 관점, 시작 질문, 결말도 바꾼다. 함께 되돌린다
      if (before) tell.current(Object.fromEntries(keys.map((key) => [key, before[key]])) as ProjectPatch, json, json.direction !== undefined && was && project.brief ? (briefStep(was, project.brief) as {back: BriefPatch; next: BriefPatch} | null) : null);
      settle();
      // 바뀌었다는 알림으로 받던 것을 setProject가 멈췄을 수 있다. 음성과 장면의 상태는 답에 없으니 다시 받는다
      void client.invalidateQueries({queryKey: ['project', p]});
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'bad_input' && keys.length > 1) {
        const all = [];
        for (const key of keys) all.push(await send({[key]: json[key]}));
        return all.every(Boolean);
      }
      // 저장하지 못했으면 고친 글을 지우지 않는다. 다음에 고칠 때나 작업실이 다시 켜졌을 때 함께 보낸다
      if (sorry(e) === 'bad_input') settle();
      else waiting.current = {...json, ...waiting.current};
      return false;
    }
  };

  useEffect(() => {
    const now = () => void flush();
    addEventListener('pagehide', now);
    return () => { removeEventListener('pagehide', now); now(); };
  }, [flush]);

  useEffect(() => { void flush(); }, [flush, joined]);

  return {
    draft, flush,
    state: (failed ? 'failed' : Object.entries(draft).some(([k, v]) => k !== 'title' || String(v).trim()) ? 'saving' : 'saved') as SaveState,
    change(patch: ProjectPatch, wait = WAIT) {
      waiting.current = {...waiting.current, ...patch};
      setDraft((old) => ({...old, ...patch}));
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, wait);
    },
  };
}

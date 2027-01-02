import fs from 'node:fs';
import path from 'node:path';
import type {FilmFile} from '../schema.ts';
import {rename, writeJson, writeText} from './files.ts';

/**
 * 완성 영상, 자막, 기록(film.json)을 잇따라 바꾼다. 새 자막과 기록을 먼저 다 적어 두고 이름만 바꾸므로, 도중에 꺼지거나 디스크가 가득 차도 settleFilm이 어느 쪽인지 안다.
 * 앞의 기록을 먼저 치워서, 바꾸는 사이에는 다른 영상이 "완성"으로 보이지 않는다
 */
const NEXT = 'next.json', SRT = 'next.srt', OLD = 'old.json';
export function replaceFilm(folder: string, made: string, srt: string, film: FilmFile) {
  const at = (name: string) => path.join(folder, name), clear = () => { for (const name of [NEXT, SRT]) fs.rmSync(at(name), {force: true}); };
  try { writeText(at(SRT), srt); writeJson(at(NEXT), film); } catch (e) { clear(); throw e; }
  if (fs.existsSync(at('film.json'))) rename(at('film.json'), at(OLD)); else fs.rmSync(at(OLD), {force: true});
  try { rename(made, at('film.mp4')); } catch (e) {
    if (fs.existsSync(at(OLD))) rename(at(OLD), at('film.json'));
    clear();
    throw e;
  }
  rename(at(SRT), at('film.srt'));
  rename(at(NEXT), at('film.json'));
  fs.rmSync(at(OLD), {force: true});
}

/** 서버를 켤 때 영상마다 한 번. 바꾸다 꺼졌으면 지금 있는 영상 파일에 맞는 기록을 제자리에 둔다 */
export function settleFilm(folder: string) {
  const at = (name: string) => path.join(folder, name);
  if (![NEXT, SRT, OLD].some((name) => fs.existsSync(at(name)))) return;
  if (!fs.existsSync(at('film.json'))) {
    const size = fs.statSync(at('film.mp4'), {throwIfNoEntry: false})?.size, fits = (name: string) => { try { return size !== undefined && (JSON.parse(fs.readFileSync(at(name), 'utf8')) as FilmFile).size === size; } catch { return false; } };
    // 새 영상이 아직 옮겨지지 않았으면 있는 것은 앞의 영상이다
    const waits = ['new.mp4', 'new.mp4.part'].some((name) => fs.existsSync(at(name)));
    if (!waits && fits(NEXT)) { if (fs.existsSync(at(SRT))) rename(at(SRT), at('film.srt')); rename(at(NEXT), at('film.json')); }
    else if (fits(OLD)) rename(at(OLD), at('film.json'));
  }
  for (const name of [NEXT, SRT, OLD]) fs.rmSync(at(name), {force: true});
}

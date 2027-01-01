import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/server/files.ts';
import {mixFilm} from '../src/server/mix.ts';
import {isBasic} from '../src/sound.ts';
import {piecesOf} from '../src/video/sound.ts';

/** sound.test.ts가 새 프로그램으로 켠다. 앞의 검사가 쓰고 놓아 둔 메모리가 섞이면 늘어난 양이 적게 나온다 */
const {given, lines, total, folder, sounds} = JSON.parse(fs.readFileSync(process.argv[2]!, 'utf8')), start = process.memoryUsage().rss, began = Date.now();
let most = start;
const watch = setInterval(() => { most = Math.max(most, process.memoryUsage().rss); }, 20);
const {file, music} = await mixFilm({lines, total, folder, pieces: piecesOf(given), fileOf: (id) => (isBasic(id) ? path.join(ROOT, 'src/effects', `${id}.wav`) : path.join(sounds, `${id}.wav`))});
clearInterval(watch);
console.log(JSON.stringify({file, music, used: (most - start) / 1024 ** 2, took: (Date.now() - began) / 1000}));

/**
 * 다른 프로그램(ffmpeg, 숨은 브라우저)에 물려줄 환경 변수. 뺄 것이 아니라 넘길 것을 적는다. 서버의 비밀 값에 새 이름이 생겨도 넘어가지 않는다 (docs/36 2장의 8번).
 * Claude에 넘기는 것은 더 좁다(connect/claude.ts).
 */
const PASSED = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TZ', 'DISPLAY', 'WAYLAND_DISPLAY', 'LD_LIBRARY_PATH', 'DYLD_LIBRARY_PATH', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'DBUS_SESSION_BUS_ADDRESS', 'CHROME_DEVEL_SANDBOX']);
const isPassed = (name: string) => PASSED.has(name.toUpperCase()) || /^(LC|XDG)_[A-Z_]+$/.test(name);
export const quietEnv = (more: Record<string, string> = {}): Record<string, string> => ({...Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value !== undefined && isPassed(name) ? [[name, value]] : []))), ...more});

/** 이 이름이 들어간 것은 비밀로 본다 */
const SECRET = /SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|LOGIN_HASH|EMAIL|(^|_)KEYS?($|_)|DATABASE_URL/i;
/** 서버를 켠 직후 부른다. 예비 방식(Remotion)이 켜는 브라우저는 이 프로그램의 환경 변수를 그대로 물려받으므로, 읽고 난 비밀은 여기서 지운다 */
export function forgetSecrets(env: NodeJS.ProcessEnv = process.env) {
  for (const name of Object.keys(env)) if (SECRET.test(name)) delete env[name];
}

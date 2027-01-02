"""로그인 전 화면의 글자만 담은 작은 글꼴을 만든다.

쓰는 법: python src/web/fonts/make.py
필요한 것: Python의 fontTools, 그리고 node. 앱을 켜거나 시험할 때는 필요 없다.
로그인 화면의 글을 고쳐 tests/first-font.test.ts가 빠진 글자를 알리면 다시 돌린다.
제목은 IBM Plex Sans KR, 나머지는 Pretendard다. 두 이름은 고친 글꼴에 쓸 수 없어(SIL OFL 1.1의 예약 이름) Studio First, Studio First Display로 바꾼다.
작업실의 제목은 이용자가 쓴 글이기도 해서 한글 전체가 있어야 한다. 자주 쓰는 2,350자와 나머지를 두 파일로 나누고, tokens.css의 unicode-range로 나머지는 쓸 때만 받게 한다.
작업실의 글꼴까지 다시 만들려면 뒤에 all을 붙인다. 글꼴의 판을 바꿀 때만 필요하다.
"""
import pathlib
import subprocess
import sys
import types


def brotli(code, data):
    return subprocess.run(['node', '-e', 'const z=require("node:zlib"),d=require("node:fs").readFileSync(0);process.stdout.write(%s)' % code], input=data, stdout=subprocess.PIPE, check=True).stdout


# fontTools가 찾는 brotli 부품 대신 node에 든 것을 쓴다
shim = types.ModuleType('brotli')
shim.MODE_FONT = 2
shim.error = RuntimeError
shim.decompress = lambda data: brotli('z.brotliDecompressSync(d)', data)
shim.compress = lambda data, mode=2, quality=11, lgwin=22: brotli('z.brotliCompressSync(d,{params:{[z.constants.BROTLI_PARAM_MODE]:2,[z.constants.BROTLI_PARAM_QUALITY]:11,[z.constants.BROTLI_PARAM_SIZE_HINT]:d.length}})', data)
sys.modules['brotli'] = shim

from fontTools.subset import Options, Subsetter  # noqa: E402
from fontTools.ttLib import TTFont  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
def plex():
    return TTFont(HERE / 'IBMPlexSansKR-Bold.woff2')


def cut(font, codes, out, was, name):
    """적은 글자만 남기고 이름을 바꿔 저장한다"""
    options = Options()
    options.flavor = 'woff2'
    options.layout_features = ['kern', 'tnum', 'ccmp', 'calt', 'liga']
    options.name_IDs = ['*']
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=codes)
    subsetter.subset(font)
    plain = [(was, name), (was.replace(' ', ''), name.replace(' ', '')), (was.split(' KR')[0], name)]
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 6, 16):
            value = str(record)
            for a, b in plain:
                value = value.replace(a, b)
            record.string = value
    # 글꼴의 이름과 저작권, 사용 조건만 남긴다. 상표 줄(7)은 바꾼 이름과 맞지 않아 뺀다
    font['name'].names = [r for r in font['name'].names if r.nameID not in (7, 18, 21, 25)]
    font.flavor = 'woff2'
    font.save(out)


# 로그인 전에 보일 수 있는 글이 있는 파일
FILES = ['src/web/login.tsx', 'src/web/landing.tsx', 'src/web/more.tsx', 'src/web/links.ts', 'src/web/broken.tsx', 'src/web/example.ts', 'src/web/api.ts', 'src/server/login.ts', 'src/server/auth.ts']
# 이용 요금, 도움말, 약관 같은 글 화면. 그 주소를 열 때만 받게 따로 둔다
READ = [*sorted(f'src/web/info/{p.name}' for p in (HERE.parent / 'info').glob('*.ts*')), 'src/web/welcome.tsx', 'src/web/account.tsx', 'src/web/links.ts', 'src/web/api.ts', 'src/web/numbers.ts', 'src/web/about.ts', 'src/models.ts']


def used(files):
    text = ''.join((ROOT / f).read_text(encoding='utf8') for f in files)
    return sorted({c for c in text if ord(c) > 126} | {chr(n) for n in range(32, 127)})


SETS = [('first', 'Studio First', used(FILES)), ('read', 'Studio Read', used(READ))]


if __name__ == '__main__':
    for short, family, letters in SETS:
        codes = [ord(c) for c in letters]
        for name in ['Regular', 'SemiBold']:
            cut(TTFont(ROOT / 'src/video/fonts' / f'Pretendard-{name}.woff2'), codes, HERE / f'{short}-{name}.woff2', 'Pretendard', family)
        cut(plex(), codes, HERE / f'{short}-Display.woff2', 'IBM Plex Sans KR', f'{family} Display')
    if 'all' in sys.argv:
        have = sorted(plex().getBestCmap())
        hangul = [c for c in have if 0xAC00 <= c <= 0xD7A3]
        # 완성형(KS X 1001)에 드는 글자는 두 바이트로 적힌다
        often = [c for c in hangul if len(chr(c).encode('euc_kr', 'ignore')) == 2]
        cut(plex(), [c for c in have if not 0xAC00 <= c <= 0xD7A3] + often, HERE / 'display.woff2', 'IBM Plex Sans KR', 'Studio Display')
        cut(plex(), sorted(set(hangul) - set(often)), HERE / 'display-rest.woff2', 'IBM Plex Sans KR', 'Studio Display')
        rest, line = sorted(set(hangul) - set(often)), []
        for c in rest:
            if line and c == line[-1][1] + 1:
                line[-1][1] = c
            else:
                line.append([c, c])
        print('unicode-range:' + ','.join('U+%X' % a if a == b else 'U+%X-%X' % (a, b) for a, b in line))
    for f in sorted(HERE.glob('*.woff2')):
        print(f.name, f.stat().st_size)
    for short, _, letters in SETS:
        with open(HERE / f'{short}.txt', 'w', encoding='utf8', newline='') as f:
            f.write(''.join(letters))
        print(short, len(letters), 'letters')

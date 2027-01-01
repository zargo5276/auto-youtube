"""로그인 전 화면의 글자만 담은 작은 글꼴을 만든다.

쓰는 법: python src/web/fonts/make.py
필요한 것: Python의 fontTools, 그리고 node. 앱을 켜거나 시험할 때는 필요 없다.
로그인 화면의 글을 고쳐 tests/first-font.test.ts가 빠진 글자를 알리면 다시 돌린다.
Pretendard라는 이름은 고친 글꼴에 쓸 수 없어(SIL OFL 1.1의 예약 이름) Studio First로 바꾼다.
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
# 로그인 전에 보일 수 있는 글이 있는 파일
FILES = ['src/web/login.tsx', 'src/web/landing.tsx', 'src/web/example.ts', 'src/web/api.ts', 'src/server/login.ts', 'src/server/auth.ts']
text = ''.join((ROOT / f).read_text(encoding='utf8') for f in FILES)
letters = sorted({c for c in text if ord(c) > 126} | {chr(n) for n in range(32, 127)})

for name in ['Regular', 'SemiBold', 'Bold']:
    options = Options()
    options.flavor = 'woff2'
    options.layout_features = ['kern', 'tnum', 'ccmp', 'calt', 'liga']
    options.name_IDs = ['*']
    font = TTFont(ROOT / 'src/video/fonts' / f'Pretendard-{name}.woff2')
    subsetter = Subsetter(options)
    subsetter.populate(text=''.join(letters))
    subsetter.subset(font)
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 6, 16):
            record.string = str(record).replace('Pretendard', 'StudioFirst' if record.nameID in (3, 6) else 'Studio First')
    font['name'].names = [r for r in font['name'].names if r.nameID not in (18, 21, 25)]
    font.flavor = 'woff2'
    out = HERE / f'first-{name}.woff2'
    font.save(out)
    print(out.name, out.stat().st_size)
with open(HERE / "first.txt", "w", encoding="utf8", newline="") as f:
    f.write("".join(letters))
print(len(letters), '자')

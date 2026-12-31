# 영상 작업실

주제를 적으면 AI와 함께 대본을 쓰고, 대사마다 맞는 사진과 영상을 찾아, 채널 템플릿에 얹은 해설 영상(MP4)을 만드는 프로그램입니다. 내 PC에서 혼자 쓰는 용도이고, 다른 기기에서는 접속할 수 없습니다.

1. **주제**: 자료를 조사하고 이야기 방향과 구성을 고릅니다.
2. **대본**: 문장마다 근거를 확인하고 더빙합니다.
3. **자료**: 장면마다 찾은 자료를 확인하고, 움직임과 자막을 고칩니다.
4. **완성**: 영상, 자막(SRT), 제목과 설명, 자료 출처를 다운로드합니다.

## 필요한 것

- Windows 10 이상, 메모리 8GB 이상. 영상을 만들 때 빈 메모리 1.1GB가 필요합니다.
- [Node.js](https://nodejs.org) 26 이상, Microsoft Edge(윈도에 들어 있습니다)
- [Claude Code](https://code.claude.com/docs/en/overview)를 설치하고 Claude 구독으로 로그인. 추가 요금이 나가는 API 방식의 로그인은 쓰지 않습니다.
- 음성 모델: [sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2)를 받아 `data/models` 폴더에 풉니다. 없어도 켜지지만 더빙을 할 수 없습니다.
- 선택: Pixabay API 키(무료). 설정 화면에서 넣습니다. 없으면 위키미디어와 NASA에서만 찾습니다.

## 켜는 법

`시작.cmd`를 더블클릭합니다. 처음에는 부품을 설치하느라 몇 분 걸리고, 끝나면 브라우저가 열립니다. 끄려면 검은 창을 닫습니다. 명령으로 켤 때는 이렇게 합니다.

```
npm ci
npm start
```

그다음 브라우저에서 http://127.0.0.1:24317 을 엽니다.

## 저장되는 곳

- 모든 작업은 `data` 폴더에 있습니다. 영상마다 `data/projects`에 폴더가 하나씩 생기고, 대본, 자료, 음성, 완성 영상이 그 안에 들어갑니다. 백업은 `data` 폴더를 통째로 복사하면 됩니다.
- API 키는 `.env`에만 저장합니다.
- `data`와 `.env`는 깃에 올라가지 않습니다.

## 밖으로 나가는 것

- Claude에 대본과 찾은 자료의 글, 작은 그림을 보냅니다.
- 자료를 조사할 때 Claude의 웹 검색을 씁니다. 검색어가 Anthropic을 거쳐 나갑니다.
- 조사에서 찾은 웹 페이지와 직접 넣은 주소는 이 PC에서 바로 엽니다. 그 사이트에 이 PC의 IP 주소가 남습니다.
- 위키미디어, NASA, Pixabay에 검색어를 보내고 사진과 영상을 받습니다.
- 영상을 만들 때마다 Remotion에 IP 주소, 페이지 주소(127.0.0.1), 성공 여부가 전달됩니다.

음성과 영상은 이 PC에서 만듭니다.

## 버전

버전마다 바뀐 점은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.

## 개발

| 명령 | 하는 일 |
|---|---|
| `npm run typecheck` | 형 검사 |
| `npm test` | 서버와 계산 검사. 진짜 Claude와 인터넷은 쓰지 않습니다 |
| `npm run test:screens` | Edge로 화면 검사 |
| `npm run test:film` | 숨은 Edge로 영상을 끝까지 만드는 검사 |
| `npm run make -- samples/space-sandwich` | 예시 영상 만들기 |

## 쓰는 부품과 이용 조건

- **Remotion**: 자체 조건입니다. 개인과 작은 팀은 무료이고, 회사는 규모에 따라 유료 라이선스가 필요합니다. 쓰기 전에 [LICENSE](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)를 확인하세요.
- **Supertonic 3**: AI 음성 모델. [이용 조건](https://huggingface.co/Supertone/supertonic-3/raw/main/LICENSE)에 따라 AI로 만든 음성임을 밝혀야 합니다.
- React, Hono, Vite, Zod, TanStack Query는 MIT, wouter는 Unlicense, sherpa-onnx와 Playwright는 Apache-2.0입니다.
- 글꼴 Pretendard와 Noto Serif KR은 SIL OFL 1.1, 지도 자료 Natural Earth는 퍼블릭 도메인입니다.
- 전체 목록과 판은 [docs/17-기술스택.md](docs/17-기술스택.md)에 있습니다.

이 저장소의 코드에는 따로 라이선스를 붙이지 않았습니다. 읽어 볼 수는 있지만, 복제하거나 고쳐 쓰려면 허락이 필요합니다. 예시 사진과 영상은 NASA 자료이고 출처는 각 폴더의 `출처.txt`에 있습니다. NASA가 이 프로그램을 추천하거나 보증하지 않습니다.

찾은 사진과 영상의 이용 조건은 자료마다 다릅니다. 완성 화면의 출처 목록을 영상 설명에 함께 올려 주세요.

# 영상 작업실

주제를 적으면 AI와 함께 대본을 쓰고, 대사마다 맞는 사진과 영상을 찾아, 영상 템플릿에 얹은 해설 영상(MP4)을 만드는 프로그램입니다. 내 PC에서 혼자 쓰거나, 서버에 올려 여러 사람이 각자 가입해 쓸 수 있습니다.

1. **주제**: 자료를 조사하고 이야기 방향과 구성을 고릅니다.
2. **대본**: AI가 문장마다 찾은 근거와 주소를 보고 사실을 확인한 뒤 더빙합니다.
3. **자료**: 장면마다 찾은 자료를 확인하고 바꿉니다. AI로 이미지나 짧은 영상을 만들 수도 있습니다.
4. **편집**: 템플릿, 자막, 화면의 움직임, 음악과 효과음을 고릅니다. 말로 요청할 수도 있습니다.
5. **완성**: 영상, 자막(SRT), 제목과 설명, 자료 출처를 다운로드하고 썸네일을 만듭니다. 대본, 자료, 음성까지 한 폴더에 모아 두고, ZIP 하나로 받을 수도 있습니다.

![첫 화면](docs/screens/landing.jpg)

![자료 화면](docs/screens/media.jpg)

## 필요한 것

- Windows 10 이상, 메모리 8GB 이상. 영상을 만들 때 빈 메모리 1.1GB가 필요합니다.
- [Node.js](https://nodejs.org) 26 이상, Microsoft Edge(윈도에 들어 있습니다)
- 글을 쓸 AI 하나: [Claude Code](https://code.claude.com/docs/en/overview)에 로그인한 Claude 구독(처음 값), 또는 설정에서 넣는 Gemini, GPT, Claude API 키. Claude 구독이 아니면 웹 검색용 Tavily 키도 필요합니다. 비용이 드는 AI는 시작하기 전에 예상 금액을 보여 줍니다.
- 음성 모델: [sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2)를 받아 `data/models` 폴더에 풉니다. 없어도 켜지지만 더빙을 할 수 없습니다.
- 선택: Pixabay API 키(무료). 설정 화면에서 넣습니다. 없으면 위키미디어와 NASA에서만 찾습니다.
- 선택: 내 목소리로 더빙하려면 Qwen이나 ElevenLabs의 API 키. 쓴 만큼 요금이 나갑니다.

## 켜는 법

`시작.cmd`를 더블클릭합니다. 처음에는 부품을 설치하느라 몇 분 걸리고, 끝나면 브라우저가 열립니다. 끄려면 검은 창을 닫습니다. 명령으로 켤 때는 이렇게 합니다.

```
npm ci
npm start
```

그다음 브라우저에서 http://127.0.0.1:24317 을 엽니다.

## 서버에 올리기

`SERVER_MODE=1`로 켜면 로그인해야 쓸 수 있습니다. Google 값을 넣으면 Google 계정으로 가입하고, 넣지 않으면 비밀번호 하나로 로그인합니다. 넣을 값은 [.env.example](.env.example)에 있습니다.

- 영상, 음성, API 키, 사용량은 사람마다 나뉩니다. 가입은 `ALLOWED_EMAILS`에 적은 이메일만 할 수 있습니다. 누구나 가입하게 열려면 서비스 이름, 운영자 이름, 문의 이메일을 모두 적고 `SIGNUP_OPEN=1`로 켭니다.
- 처음 가입한 회원은 나이와 이용약관을 확인해야 작업할 수 있습니다. 들어 있는 이용약관과 처리방침은 법률 검토를 받지 않은 초안입니다. 그대로 쓰지 말고 고쳐서 쓰고, 시행일은 `src/legal.ts`에 적습니다.
- 영상은 접속한 사람의 PC 브라우저가 그리고, 서버는 소리를 섞어 붙입니다. 만드는 동안 창을 열어 둬야 하고, 닫으면 쉬었다가 이어서 만듭니다. 휴대전화에서는 만들 수 없습니다.
- 회원마다 영상 수, 용량, 하루 작업 수에 한도가 있습니다. 값은 `src/server/limits.ts`에서 고칩니다.
- 로그인하지 않아도 예시 영상의 대본, 자료, 편집 화면을 둘러볼 수 있습니다.
- 운영자는 완성 영상 하나를 로그인 없이 보는 주소로 공유할 수 있습니다. 처음에는 꺼져 있습니다.
- `FILM_BY=server`로 켜면 서버가 영상을 그립니다. 창을 닫아도 되지만 메모리가 4GB 필요합니다.
- 리눅스에서는 `Dockerfile`로 만든 상자에서 예시 영상을 음성부터 완성까지 만들어 점검합니다(`box` 워크플로). 시험에는 가짜 Google을 썼고, 실제 Google 로그인은 아직 확인하지 않았습니다.

## 저장되는 곳

- 모든 작업은 `data` 폴더에 있습니다. 영상마다 `data/projects`에 폴더가 하나씩 생기고, 대본, 자료, 음성, 완성 영상이 그 안에 들어갑니다. 완성한 영상은 대본, 자료와 함께 그 안의 `완성본` 폴더에 복사해 둡니다. 여기 있는 파일은 고쳐도 원본이 바뀌지 않습니다. 백업은 `data` 폴더를 통째로 복사하면 됩니다. 되살릴 때는 앱을 끄고 `npm run restore -- <백업 파일이나 폴더>`를 실행합니다. 쓰던 자료는 `data/before-restore`에 남습니다.
- API 키는 `.env`에만 저장합니다. 서버에서는 회원마다 암호화해 `data`에 저장하고 백업 파일에는 넣지 않습니다.
- `data`와 `.env`는 깃에 올라가지 않습니다.

## 밖으로 나가는 것

- 설정에서 고른 AI(Claude, Gemini, GPT 등)에 대본과 찾은 자료의 글, 작은 그림을 보냅니다. Gemini 무료 구간에 보낸 내용은 구글의 제품 개선에 쓰일 수 있습니다.
- 자료를 조사할 때 웹 검색을 씁니다. 검색어가 Claude를 쓰면 Anthropic, 다른 AI를 쓰면 Tavily를 거쳐 나갑니다.
- 내 목소리를 만들 때만, 확인을 받은 뒤 녹음을 고른 회사(Qwen이나 ElevenLabs)에 보냅니다. 더빙할 대본도 그 회사에 보냅니다.
- 조사에서 찾은 웹 페이지와 직접 넣은 주소는 이 PC에서 바로 엽니다. 그 사이트에 이 PC의 IP 주소가 남습니다.
- 위키미디어, NASA, Pixabay에 검색어를 보내고 사진과 영상을 받습니다.
- 영상을 만들 때마다 Remotion에 IP 주소, 페이지 주소, 성공 여부가 전달됩니다. 서버에서는 만드는 사람의 브라우저에서 나갑니다.

기본 음성은 이 프로그램이 도는 컴퓨터에서 만듭니다.

## 버전

버전마다 바뀐 점은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.

## 개발

| 명령 | 하는 일 |
|---|---|
| `npm run typecheck` | 형 검사 |
| `npm test` | 서버와 계산 검사. 진짜 Claude와 인터넷은 쓰지 않습니다 |
| `npm run test:screens` | Edge로 화면 검사 |
| `npm run test:film` | 숨은 Edge로 영상을 끝까지 만드는 검사 |
| `npm run test:ci` | GitHub에서 도는 검사. 브라우저와 음성 모델 없이 돕니다 |
| `npm run make -- samples/space-sandwich` | 예시 영상 만들기 |

## 쓰는 부품과 이용 조건

- **Remotion**: 자체 조건입니다. 개인과 작은 팀은 무료이고, 회사는 규모에 따라 유료 라이선스가 필요합니다. 쓰기 전에 [LICENSE](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)를 확인하세요.
- **Supertonic 3**: AI 음성 모델. [이용 조건](https://huggingface.co/Supertone/supertonic-3/raw/main/LICENSE)에 따라 AI로 만든 음성임을 밝혀야 합니다.
- React, Hono, Vite, Zod, TanStack Query, Better Auth는 MIT, wouter는 Unlicense, sherpa-onnx와 Playwright는 Apache-2.0입니다.
- 글꼴 Pretendard, IBM Plex Sans KR, 고운바탕, 고운돋움은 SIL OFL 1.1, 지도 자료 Natural Earth는 퍼블릭 도메인입니다.
- 전체 목록과 판은 [docs/17-기술스택.md](docs/17-기술스택.md)에 있습니다.

이 저장소의 코드에는 따로 라이선스를 붙이지 않았습니다. 읽어 볼 수는 있지만, 복제하거나 고쳐 쓰려면 허락이 필요합니다. 예시 사진과 영상은 NASA 자료이고 출처는 각 폴더의 `출처.txt`에 있습니다. NASA가 이 프로그램을 추천하거나 보증하지 않습니다.

찾은 사진과 영상의 이용 조건은 자료마다 다릅니다. 완성 화면의 출처 목록을 영상 설명에 함께 올려 주세요.

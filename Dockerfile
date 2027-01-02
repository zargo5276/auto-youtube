# 인터넷에 올릴 때 쓰는 상자. 이 PC에서 시작.cmd로 켤 때는 쓰지 않는다. 올리는 법은 docs/31-배포-안내.md

# 1. 화면을 묶는다. 묶는 도구(vite)는 마지막 상자에 넣지 않는다
FROM node:26-trixie-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY src ./src
COPY samples ./samples
RUN npx vite build

# 2. 음성 모델. 받은 파일이 우리가 확인한 것과 같은지 견준다. 이용 조건(LICENSE)은 모델 폴더에 함께 있다
FROM node:26-trixie-slim AS voice
ARG MODEL=sherpa-onnx-supertonic-3-tts-int8-2026-05-11
ARG MODEL_SHA256=82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl bzip2
RUN curl -fsSL --retry 3 -o /tmp/model.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${MODEL}.tar.bz2" \
  && echo "${MODEL_SHA256}  /tmp/model.tar.bz2" | sha256sum -c - \
  && mkdir /models && tar -xjf /tmp/model.tar.bz2 --no-same-owner -C /models && test -f "/models/${MODEL}/LICENSE"

# 3. 실제로 도는 상자
FROM node:26-trixie-slim
# 영상을 만드는 숨은 브라우저. 설치나 H.264 압축이 안 되면 이 한 줄만 msedge로 바꾼다. 까닭은 docs/17 2장
ARG BROWSER=chrome
# 영상을 만드는 동안의 큰 파일은 볼륨이 아니라 상자의 임시 디스크(SCRATCH_DIR)에 둔다
ENV NODE_ENV=production SERVER_MODE=1 DATA_DIR=/data SCRATCH_DIR=/tmp/studio-work MODELS_DIR=/models FILM_BROWSER=${BROWSER} TZ=Asia/Seoul LANG=C.UTF-8
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini tzdata fonts-noto-cjk fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
RUN npx playwright-core install --with-deps "${BROWSER}" && rm -rf /var/lib/apt/lists/*
# 기본 방식이 안 될 때 쓰는 예비 브라우저도 미리 받는다. 켜진 뒤에는 앱의 폴더에 쓸 수 없다
RUN node -e "import('@remotion/renderer').then((r) => r.ensureBrowser())" && mkdir -p node_modules/.cache && chown node:node node_modules/.cache
COPY --from=voice /models /models
COPY --from=web /app/build ./build
COPY src ./src
COPY samples ./samples
COPY deploy/start.sh ./deploy/start.sh
RUN chmod 755 deploy/start.sh && echo "${BROWSER}" > deploy/browser
# 관리자로 켜지만 start.sh가 볼륨의 주인만 바꾸고 곧바로 일반 계정(node)이 된다
ENTRYPOINT ["tini", "--", "/app/deploy/start.sh"]
CMD ["node", "src/server/main.ts"]

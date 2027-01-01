#!/bin/sh
# 상자가 켜질 때 가장 먼저 돈다. 볼륨은 관리자 소유로 붙으므로, 자료 폴더의 주인을 바꾼 뒤 일반 계정으로 앱을 켠다.
# 상자 안에서 다른 명령을 같은 계정으로 돌릴 때도 쓴다: /app/deploy/start.sh npm run check:server
set -eu
# 상자의 설정(ENV)이 넘어오지 않는 접속에서도 같은 곳을 본다
export DATA_DIR="${DATA_DIR:-/data}" MODELS_DIR="${MODELS_DIR:-/models}" FILM_BROWSER="${FILM_BROWSER:-$(cat /app/deploy/browser)}"
cd /app
if [ "$(id -u)" = 0 ]; then
  mkdir -p "$DATA_DIR"
  find "$DATA_DIR" ! -user node -exec chown -h node:node {} +
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups --no-new-privs "$0" "$@"
fi
umask 077
exec "$@"

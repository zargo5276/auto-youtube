@echo off
chcp 65001 >nul
title 영상 작업실
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 없습니다. https://nodejs.org 에서 26 이상을 설치한 뒤 다시 실행해 주세요.
  pause
  exit /b 1
)
if not exist node_modules (
  echo 처음 한 번만 필요한 부품을 설치합니다. 몇 분 걸릴 수 있습니다.
  call npm ci
  if errorlevel 1 (
    echo 설치하지 못했습니다. 인터넷 연결을 확인하고 다시 실행해 주세요.
    pause
    exit /b 1
  )
)
node src/server/main.ts --open --local-ai
if errorlevel 1 pause

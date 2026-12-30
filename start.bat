@echo off
chcp 65001 >nul
title Global Watch Map
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 找不到 Node.js。請先安裝 https://nodejs.org/ 之後再執行一次。
  pause
  exit /b 1
)
echo 正在啟動全球即時態勢圖，瀏覽器會自動開啟 http://localhost:8787
echo 這個視窗要保持開啟；關閉視窗或按 Ctrl+C 就會停止。
set GWM_OPEN=1
node server.js
pause

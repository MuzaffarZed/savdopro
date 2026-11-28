@echo off
chcp 65001 >nul
title SavdoPro — Yagona Tarmoq va Boshliq Serveri (Dasturchi: MuzaffarZed)
cd /d "%~dp0.."

echo ============================================================
echo   SavdoPro Yagona Tarmoq Serveri (Boshliq Kompyuteri)
echo   Dasturchi: MuzaffarZed
echo ============================================================
echo.

if not defined SAVDOPRO_NETWORK_CODE set SAVDOPRO_NETWORK_CODE=savdopro-2026
if not defined SAVDOPRO_PORT set SAVDOPRO_PORT=8787

if not exist "sync-server\data" mkdir "sync-server\data"
if exist "sync-server\data\tunnel-url.txt" del /f /q "sync-server\data\tunnel-url.txt"

echo [1/2] Server ishga tushirilmoqda (Port %SAVDOPRO_PORT%)...
echo Tarmoq kodi: %SAVDOPRO_NETWORK_CODE%
echo.

where cloudflared >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  echo [2/2] cloudflared topildi! Tashqi 4G/internet uchun HTTPS tunnel ham yoqilmoqda...
  start "SavdoPro HTTPS Tunnel" powershell -NoProfile -Command "cloudflared tunnel --url http://127.0.0.1:%SAVDOPRO_PORT% 2>&1 | ForEach-Object { $_; if ($_ -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $matches[0] | Set-Content -Path 'sync-server\data\tunnel-url.txt' -Encoding ascii -NoNewline } }"
) else (
  echo [2/2] Faqat lokal Wi-Fi tarmog'i rejimi (cloudflared topilmadi).
)

start "" "http://localhost:%SAVDOPRO_PORT%/boss"
node sync-server\server.mjs
pause

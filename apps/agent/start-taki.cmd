@echo off
rem TAKI Agentic AI - chay he thong tren Windows (API 8787, giao dien 5173, ZL-CRM 3000/5174, PostgreSQL ZL-CRM 5433)
rem Bam doi file nay (hoac shortcut tren Desktop). Dung: dong cua so nay (hoac Ctrl+C).
chcp 65001 >nul
title TAKI Agentic AI - Server
cd /d "%~dp0"
where node >nul 2>nul || (echo Chua co Node.js - hay chay INSTALL.cmd truoc. & pause & exit /b 1)
where pnpm >nul 2>nul || (echo Chua co pnpm - hay chay INSTALL.cmd truoc. & pause & exit /b 1)
if not exist "node_modules" (echo Chua cai thu vien - hay chay INSTALL.cmd truoc. & pause & exit /b 1)
echo ============================================================================
echo   DANG KHOI DONG TAKI AGENTIC AI (API 8787 + WEB 5173 + ZALO CRM)...
echo   Trinh duyet se tu dong mo ngay khi he thong san sang.
echo ============================================================================
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'scripts/dev\.mjs|apps/api/src/server\.ts|apps/web/vite\.config\.ts|fb-chrome|flow-chrome' } | ForEach-Object { taskkill /F /T /PID $_.ProcessId 2>$null }; Get-NetTCPConnection -LocalPort 8787,5173,3000,5174,9333,9335,9336,9337,9338 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /F /T /PID $_.OwningProcess 2>$null }" >nul 2>nul
start "" powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 45; $i++) { Start-Sleep -Milliseconds 1000; try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8787/v1/platforms' -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop; if ($r.StatusCode -eq 200) { Start-Process 'chrome.exe' 'http://localhost:5173'; break } } catch {} }"
call pnpm dev
pause

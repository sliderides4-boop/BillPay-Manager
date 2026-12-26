@echo off
setlocal
cd /d "%~dp0"
set WRANGLER_SEND_METRICS=false

where node >nul 2>&1
if errorlevel 1 goto no_node
where npm >nul 2>&1
if errorlevel 1 goto no_node
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)"
if errorlevel 1 goto no_node

if not exist "node_modules\.bin\wrangler.cmd" (
  call npm ci
  if errorlevel 1 goto failed
)
call npm run build
if errorlevel 1 goto failed
call npm run db:migrate
if errorlevel 1 goto failed
echo Open http://127.0.0.1:8787 after the local server is ready.
call npm run dev
if errorlevel 1 goto failed
exit /b 0

:no_node
echo Install Node.js 24 or newer with npm, then open this file again.
pause
exit /b 1

:failed
echo BillPay Manager could not start. Review the error above.
pause
exit /b 1

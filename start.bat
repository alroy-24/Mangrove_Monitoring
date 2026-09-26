@echo off
REM ============================================================================
REM  Mangrove Monitor - everyday / demo launcher (low memory)
REM
REM  - Frontend runs as a production build (far less RAM than "npm run dev")
REM  - Backend runs without --reload (no second watcher process)
REM  - Each server gets its own minimised window, independent of VS Code or any
REM    terminal, so closing an editor or a low-memory cleanup does not stop them.
REM
REM  Usage:   start.bat            start (builds the frontend on first run)
REM           start.bat rebuild    rebuild the frontend after code changes, then start
REM
REM  For development with hot reload use run.bat instead.
REM ============================================================================
setlocal
set "ROOT=%~dp0"
set "FRONTEND=%ROOT%frontend"
set "STANDALONE=%FRONTEND%\.next\standalone"

if /i "%~1"=="rebuild" goto build
if not exist "%STANDALONE%\server.js" goto build
goto assets

:build
echo Building the frontend (takes a minute)...
pushd "%FRONTEND%"
call npm run build
if errorlevel 1 (
    popd
    echo.
    echo Frontend build FAILED - see the errors above.
    pause
    exit /b 1
)
popd

:assets
REM Next.js standalone output needs its static files copied next to server.js
robocopy "%FRONTEND%\.next\static" "%STANDALONE%\.next\static" /E /NFL /NDL /NJH /NJS /NP >nul
if exist "%FRONTEND%\public" robocopy "%FRONTEND%\public" "%STANDALONE%\public" /E /NFL /NDL /NJH /NJS /NP >nul

echo Starting backend on http://localhost:8002 ...
start "Mangrove Backend (port 8002)" /min /D "%ROOT%backend" cmd /k "set "PYTHONUTF8=1" && python -m uvicorn api:app --port 8002 --timeout-graceful-shutdown 3"

echo Starting frontend on http://localhost:3000 ...
start "Mangrove Frontend (port 3000)" /min /D "%STANDALONE%" cmd /k "set "PORT=3000" && set "HOSTNAME=localhost" && node server.js"

timeout /t 6 /nobreak >nul
start "" http://localhost:3000/live
echo.
echo Mangrove Monitor is running. Close the two minimised windows to stop it.
endlocal

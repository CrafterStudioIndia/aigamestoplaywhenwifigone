@echo off
setlocal
cd /d "%~dp0"

REM Verify real Python (ignores Windows 10/11 Microsoft Store app execution alias stubs)
py -3 -c "import http.server" >nul 2>&1
if %errorlevel%==0 (
    echo Starting Cosmic Carnival on http://127.0.0.1:8080 ^(Press Ctrl+C to stop^)...
    start "" /b cmd /c "timeout /t 1 /nobreak >nul & start "" http://127.0.0.1:8080"
    py -3 -m http.server 8080 --bind 127.0.0.1
    goto :eof
)

python -c "import http.server" >nul 2>&1
if %errorlevel%==0 (
    echo Starting Cosmic Carnival on http://127.0.0.1:8080 ^(Press Ctrl+C to stop^)...
    start "" /b cmd /c "timeout /t 1 /nobreak >nul & start "" http://127.0.0.1:8080"
    python -m http.server 8080 --bind 127.0.0.1
    goto :eof
)

echo Opening index.html directly in your default Windows browser...
start "" "%~dp0index.html"

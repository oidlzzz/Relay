@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
echo Starting Relay...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File ".\scripts\launch.ps1"
set "relay_result=%errorlevel%"
popd
if not "%relay_result%"=="0" if not "%RELAY_NO_PAUSE%"=="1" pause
exit /b %relay_result%

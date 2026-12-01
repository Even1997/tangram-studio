@echo off
node "%~dp0app\scripts\dev-preview.cjs"
exit /b %errorlevel%

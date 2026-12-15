@echo off
rem Starts Skriver in the background (no console window) and opens the editor window.
rem The server quits on its own when the last editor window closes.
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process node -ArgumentList '\"%~dp0server.js\"' -WindowStyle Hidden"

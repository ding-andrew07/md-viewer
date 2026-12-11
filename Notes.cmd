@echo off
rem Starts the Notes helper in the background (no console window) and opens the app window.
rem If it is already running, this just opens another window.
start "" pythonw "%~dp0server.py"

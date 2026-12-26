@echo off
title Sari-sari store inventory
python "%~dp0server.py" %*
if errorlevel 1 pause

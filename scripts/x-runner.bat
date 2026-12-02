@echo off
chcp 65001 >nul
title Runner X
cd /d "%~dp0.."

set "NODE=node"
if exist "%~dp0..\..\node\node.exe" set "NODE=%~dp0..\..\node\node.exe"
if not exist "%~dp0..\..\node\node.exe" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo No se encontro Node.js. Copia la carpeta "node" junto a control-x.
    pause
    exit /b 1
  )
)

if not defined CX_X_DEVICES set "CX_X_DEVICES=1-20"
if not defined CX_MAX_SLOTS set "CX_MAX_SLOTS=20"

echo X: equipos %CX_X_DEVICES% | slots %CX_MAX_SLOTS%
"%NODE%" scripts\x-runner.js
pause

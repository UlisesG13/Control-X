@echo off
chcp 65001 >nul
title Runner Facebook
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

rem Equipos de Facebook. Ajustar al numero real de la PC nueva.
if not defined CX_FB_DEVICES set "CX_FB_DEVICES=21-40"
if not defined CX_FB_GOAL set "CX_FB_GOAL=100"
rem Si hay mas de 20 telefonos en paralelo, subir tambien CX_MAX_SLOTS.
if not defined CX_MAX_SLOTS set "CX_MAX_SLOTS=20"

echo Facebook: equipos %CX_FB_DEVICES% | meta %CX_FB_GOAL% Likes | slots %CX_MAX_SLOTS%
"%NODE%" scripts\fb-runner.js
pause

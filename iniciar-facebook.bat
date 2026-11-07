@echo off
chcp 65001 >nul
title Puente Facebook - Control
cd /d "%~dp0"

rem Rol de esta PC: solo Facebook (8788).
set "CX_ROLE=facebook"

rem Node portable del paquete de migracion (..\node\node.exe) o el del sistema.
set "NODE=node"
if exist "%~dp0..\node\node.exe" (
  set "NODE=%~dp0..\node\node.exe"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo.
    echo No se encontro Node.js.
    echo Copia la carpeta "node" junto a control-x o instala Node 22 o superior.
    echo.
    pause
    exit /b 1
  )
)

echo Iniciando puente Facebook (solo 8788)...
"%NODE%" puente.js
pause

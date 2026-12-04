# Espera a que el puente quede libre (sin lote de X), lo reinicia con el
# codigo nuevo de Facebook y arranca el runner de Facebook con TODAS las
# cuentas y paginas de cada equipo (CX_FB_PER_DEVICE=-1).
# Se ejecuta una sola vez: deja scripts\reload.lock.

$ErrorActionPreference = 'SilentlyContinue'
$root = 'C:\Users\polli\OneDrive\Desktop\AI Engine\control-x'
$lock = Join-Path $root 'scripts\reload.lock'
$tmp  = Join-Path $env:TEMP 'opencode'

if (Test-Path $lock) { exit 0 }

try {
  $st = Invoke-RestMethod 'http://127.0.0.1:8787/api/status' -TimeoutSec 5
} catch {
  # Puente caido: no es el momento de este script (lo levanta el operador).
  exit 0
}
if ($st.running) { exit 0 }

Set-Content -Path $lock -Value (Get-Date -Format o) -Encoding UTF8

# Matar solo el proceso que escucha en 8787.
$pids = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -eq 8787 } |
  Select-Object -ExpandProperty OwningProcess -Unique
foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

$node = 'C:\Program Files\nodejs\node.exe'
Start-Process -FilePath $node -ArgumentList 'puente.js','--no-open' -WorkingDirectory $root `
  -RedirectStandardOutput (Join-Path $tmp 'puente-run.log') `
  -RedirectStandardError  (Join-Path $tmp 'puente.err.log') -WindowStyle Hidden
Start-Sleep -Seconds 9

# Runner de Facebook con todas las cuentas/paginas de cada equipo.
$env:CX_FB_PER_DEVICE = '-1'
$env:CX_FB_GOAL = '999'
$env:CX_FB_CONC = '0'
Start-Process -FilePath $node -ArgumentList 'scripts\fb-runner.js' -WorkingDirectory $root `
  -RedirectStandardOutput (Join-Path $tmp 'fbr.out.log') `
  -RedirectStandardError  (Join-Path $tmp 'fbr.err.log') -WindowStyle Hidden

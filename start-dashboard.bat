@echo off
cd /d "%~dp0"
if not defined PORT set "PORT=3456"

powershell -NoProfile -Command "$procIds = Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique; foreach ($id in $procIds) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $id) -ErrorAction SilentlyContinue; if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'roblox-afk-dashboard|server\.js|next') { Write-Host ('Menghentikan instance dashboard lama (PID ' + $p.ProcessId + ')...'); Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 400 } }"

if not exist "node_modules" (
  echo Menginstall dependensi Next.js...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist ".next\BUILD_ID" (
  echo Membangun aplikasi Next.js...
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo Menjalankan Roblox AFK Dashboard (Next.js) di http://127.0.0.1:%PORT% ...
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:%PORT%'"
npx next start -H 0.0.0.0 -p %PORT%
pause

# Starts the Python server and the web app, each in its own window.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Start-Process powershell -ArgumentList "-NoExit", "-Command",
  "Set-Location '$root\backend'; .\.venv\Scripts\python.exe -m uvicorn app.api:app --port 8000"
# Rebuild each time (about half a minute), so that code changes are always included.
Push-Location "$root\frontend"; npm run build; Pop-Location
Start-Process powershell -ArgumentList "-NoExit", "-Command",
  "Set-Location '$root\frontend'; npm run start -- -H 127.0.0.1 -p 3000"
Write-Host "Open http://localhost:3000"

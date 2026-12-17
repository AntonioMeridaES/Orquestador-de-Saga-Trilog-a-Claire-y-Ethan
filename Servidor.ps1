param(
  [ValidateSet('Start', 'Restart', 'Stop')][string]$Action = 'Start',
  [switch]$OpenBrowser
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$serverFile = Join-Path $projectRoot 'server.ts'
$runtimeDir = Join-Path $projectRoot '.runtime'
$recordFile = Join-Path $runtimeDir 'server.json'
$pageUrl = 'http://localhost:3000'
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
$healthScript = Join-Path $projectRoot 'scripts/serverHealth.mjs'
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null

function Stop-OwnedServer {
  if (-not (Test-Path -LiteralPath $recordFile)) { return }
  $record = Get-Content -LiteralPath $recordFile -Raw | ConvertFrom-Json
  $ownedProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.processId)" -ErrorAction SilentlyContinue
  if ($ownedProcess) {
    if (-not $ownedProcess.CommandLine -or $ownedProcess.CommandLine.IndexOf($serverFile, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
      throw 'El proceso guardado no corresponde a este proyecto. No se ha detenido.'
    }
    Stop-Process -Id $record.processId -ErrorAction Stop
    Wait-Process -Id $record.processId -Timeout 5 -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $recordFile -ErrorAction SilentlyContinue
}

if ($Action -in @('Restart', 'Stop')) { Stop-OwnedServer }
if ($Action -eq 'Stop') { Write-Output 'Servidor detenido.'; exit 0 }

$alreadyRunning = $false
if (Test-Path -LiteralPath $recordFile) {
  $record = Get-Content -LiteralPath $recordFile -Raw | ConvertFrom-Json
  $ownedProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.processId)" -ErrorAction SilentlyContinue
  if ($ownedProcess) {
    if (-not $ownedProcess.CommandLine -or $ownedProcess.CommandLine.IndexOf($serverFile, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
      throw 'El proceso guardado no corresponde a este proyecto. No se ha modificado.'
    }
    $healthJson = & $nodeExecutable $healthScript
    $alreadyRunning = $LASTEXITCODE -eq 0
    if (-not $alreadyRunning) { throw 'El proceso existe pero no responde. Usa Reiniciar.cmd.' }
  }
}
if ($alreadyRunning) {
  Write-Output "El servidor ya esta iniciado: $pageUrl"
} else {
  if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'dist/index.html'))) {
    Push-Location $projectRoot
    try { & npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'No se pudo compilar la pagina.' } }
    finally { Pop-Location }
  }
  $env:NODE_ENV = 'production'
  $env:PORT = '3000'
  $serverProcess = Start-Process -FilePath $nodeExecutable -ArgumentList @('--import', 'tsx', ('"{0}"' -f $serverFile)) `
    -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $runtimeDir 'server.log') `
    -RedirectStandardError (Join-Path $runtimeDir 'server-error.log')
  @{ processId = $serverProcess.Id; root = $projectRoot; url = $pageUrl } | ConvertTo-Json | Set-Content -LiteralPath $recordFile -Encoding UTF8
  $ready = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 400
    if ($serverProcess.HasExited) { break }
    $healthJson = & $nodeExecutable $healthScript
    if ($LASTEXITCODE -eq 0 -and $healthJson) {
      $health = $healthJson | ConvertFrom-Json
      $ready = $true
      break
    }
  }
  if (-not $ready) { throw "El servidor no ha respondido. Revisa los registros en $runtimeDir" }
  Write-Output "Servidor iniciado: $pageUrl"
  Write-Output "API configurada: $($health.apiKeyConfigured). Pausas: Hydrogen 13 s; Flash-Lite 5 s (con control adicional de TPM)."
}
if ($OpenBrowser) { Start-Process $pageUrl }

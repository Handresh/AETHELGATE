param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
try {
    $gameRoot = $PSScriptRoot
    $gameUrl = 'http://localhost:8000'
    $nodeCandidates = @((Join-Path $env:ProgramFiles 'nodejs\node.exe'), (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'))
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($nodeCommand) { $nodeCandidates += $nodeCommand.Source }
    $gameNode = $nodeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$gameNode) { throw 'No se encontró Node.js. Instala Node.js para iniciar AETHELGATE.' }
    $prepareProcess = Start-Process -FilePath $gameNode -ArgumentList 'prepare-pwa.cjs' -WorkingDirectory $gameRoot -WindowStyle Hidden -Wait -PassThru
    if ($prepareProcess.ExitCode -ne 0) { throw 'No se pudo preparar la actualización del juego.' }
    function Test-GameServer {
        try {
            $reply = Invoke-WebRequest -Uri "http://127.0.0.1:8000/manifest.webmanifest" -UseBasicParsing -TimeoutSec 5
            $manifestText = if ($reply.Content -is [byte[]]) { [System.Text.Encoding]::UTF8.GetString($reply.Content) } else { [string]$reply.Content }; $manifest = $manifestText | ConvertFrom-Json
            return $manifest.name -eq 'AETHELGATE'
        } catch { return $false }
    }
    if (!(Test-GameServer)) {
        Start-Process -FilePath $gameNode -ArgumentList 'server.cjs' -WorkingDirectory $gameRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $gameRoot 'launcher-server.log') -RedirectStandardError (Join-Path $gameRoot 'launcher-error.log') | Out-Null
        $ready = $false
        for ($attempt = 0; $attempt -lt 12; $attempt++) {
            if (Test-GameServer) { $ready = $true; break }
            Start-Sleep -Milliseconds 250
        }
        if (!$ready) { throw 'No se pudo iniciar AETHELGATE en el puerto 8000. Otro programa podría estar usándolo. Revisa launcher-error.log.' }
    }
    if ($CheckOnly) { Write-Output 'AETHELGATE: servidor listo; se reutiliza si ya está activo.'; exit 0 }
    $browserCandidates = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
        (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
    )
    $gameBrowser = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$gameBrowser) { throw 'No se encontró Edge ni Chrome para abrir la ventana del juego.' }
    # Ventana interactiva solicitada por el usuario; comparte los datos del sitio de la PWA.
    Start-Process -FilePath $gameBrowser -ArgumentList "--app=$gameUrl/index.html" | Out-Null
} catch {
    if ($CheckOnly) { Write-Error $_; exit 1 }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'AETHELGATE', 'OK', 'Error') | Out-Null
    exit 1
}

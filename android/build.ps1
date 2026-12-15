param(
    [string] $AndroidSdk = $env:ANDROID_HOME,
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $BuildToolsVersion = '36.0.0',
    [string] $Keystore = (Join-Path $(if ($env:ANDROID_USER_HOME) { $env:ANDROID_USER_HOME } else { Join-Path $env:USERPROFILE '.android' }) 'debug.keystore')
)

$ErrorActionPreference = 'Stop'

function Invoke-AndroidTool([string] $Tool, [string[]] $Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$(Split-Path -Leaf $Tool) terminó con código $LASTEXITCODE."
    }
}

if (!$AndroidSdk -or !$JavaHome) { throw 'Configura ANDROID_HOME y JAVA_HOME antes de compilar.' }
$toolsPath = Join-Path $AndroidSdk "build-tools/$BuildToolsVersion"
$platform = Join-Path $AndroidSdk 'platforms/android-36/android.jar'
$javac = Join-Path $JavaHome 'bin/javac.exe'
foreach ($dependency in @($toolsPath, $platform, $javac)) {
    if (!(Test-Path -LiteralPath $dependency)) { throw "Falta la dependencia $dependency" }
}
if (!(Test-Path -LiteralPath $Keystore)) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent ([IO.Path]::GetFullPath($Keystore))) | Out-Null
    Invoke-AndroidTool (Join-Path $JavaHome 'bin/keytool.exe') @(
        '-genkeypair', '-storetype', 'PKCS12', '-keystore', $Keystore, '-storepass', 'android',
        '-alias', 'androiddebugkey', '-keypass', 'android', '-dname', 'CN=Android Debug,O=Android,C=US',
        '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000'
    )
}

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'app/src/main'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stage = Join-Path $tempRoot ('aethelgate-android-' + [guid]::NewGuid())
try {
    $res = Join-Path $stage 'res'
    $iconDirectory = Join-Path $res 'drawable-nodpi'
    $classes = Join-Path $stage 'classes'
    $dex = Join-Path $stage 'dex'
    $compiled = Join-Path $stage 'resources.zip'
    $unsigned = Join-Path $stage 'unsigned.apk'
    $aligned = Join-Path $stage 'aligned.apk'
    $signed = Join-Path $stage 'signed.apk'
    New-Item -ItemType Directory -Path $iconDirectory, $classes, $dex -Force | Out-Null

    Copy-Item -LiteralPath (Join-Path $root 'assets/icons/icon-512.png') -Destination (Join-Path $iconDirectory 'aethelgate.png')

    $aapt = Join-Path $toolsPath 'aapt2.exe'
    Invoke-AndroidTool $aapt @('compile', '--dir', $res, '-o', $compiled)
    Invoke-AndroidTool $aapt @('link', '-o', $unsigned, '-I', $platform, '--manifest', (Join-Path $source 'AndroidManifest.xml'), $compiled)
    Invoke-AndroidTool $javac @('--release', '11', '-encoding', 'UTF-8', '-classpath', $platform, '-d', $classes, (Join-Path $source 'java/com/aethelgate/game/MainActivity.java'))
    $classFiles = (Get-ChildItem -LiteralPath $classes -Filter '*.class' -Recurse).FullName
    Invoke-AndroidTool (Join-Path $toolsPath 'd8.bat') (@('--release', '--min-api', '29', '--lib', $platform, '--output', $dex) + $classFiles)

    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $apk = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apk, (Join-Path $dex 'classes.dex'), 'classes.dex') | Out-Null
        $webFiles = @('index.html','styles.css','screens.css','app.js','card-motion.js','game-audio.js','pwa.js','manifest.webmanifest')
        $webFiles += Get-ChildItem -LiteralPath (Join-Path $root 'src') -File -Recurse -Filter '*.js' | ForEach-Object { $_.FullName.Substring($root.Length + 1) }
        $webFiles += Get-ChildItem -LiteralPath (Join-Path $root 'assets') -File -Recurse |
            Where-Object { $_.Extension -notin @('.jpg','.jpeg') -or !(Test-Path -LiteralPath ([IO.Path]::ChangeExtension($_.FullName, '.webp'))) } |
            ForEach-Object { $_.FullName.Substring($root.Length + 1) }
        foreach ($file in $webFiles) {
            # AssetManager abre las rutas del APK con barras normales.
            $entry = 'assets/' + $file.Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apk, (Join-Path $root $file), $entry) | Out-Null
        }
    } finally {
        $apk.Dispose()
    }

    $zipalign = Join-Path $toolsPath 'zipalign.exe'
    $signer = Join-Path $toolsPath 'apksigner.bat'
    Invoke-AndroidTool $zipalign @('-f', '4', $unsigned, $aligned)
    Invoke-AndroidTool $signer @('sign', '--ks', $Keystore, '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:android', '--out', $signed, $aligned)
    Invoke-AndroidTool $signer @('verify', '--verbose', $signed)
    $output = Join-Path $PSScriptRoot 'AETHELGATE.apk'
    try {
        Copy-Item -LiteralPath $signed -Destination $output -Force
    } catch {
        & node -e "require('node:fs').copyFileSync(process.argv[1], process.argv[2])" $signed $output
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo copiar el APK firmado.' }
    }
    Write-Output $output
} finally {
    if (Test-Path -LiteralPath $stage) {
        $resolved = (Resolve-Path -LiteralPath $stage).Path
        if ([IO.Path]::GetDirectoryName($resolved) -eq $tempRoot.TrimEnd([char[]]'\/') -and (Split-Path -Leaf $resolved) -like 'aethelgate-android-*') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}

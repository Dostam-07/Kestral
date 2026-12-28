# Launch only the unpacked binary. All profiles here are disposable test data.
param([switch]$Development)
$ErrorActionPreference = 'Stop'
$exe=if($Development){(Resolve-Path '.\node_modules\electron\dist\electron.exe').Path}else{(Resolve-Path '.\dist\win-unpacked\Kestrel.exe').Path}

$root=Join-Path '.smoke-data' ('package-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
$env:ELECTRON_RUN_AS_NODE=$null
function Test-KestrelProfile([string]$profileName,[string]$runName,[string]$expected) {
  $folder=Join-Path $root $profileName
  $log=Join-Path $root "$runName.log"
  $err=Join-Path $root "$runName.err"
  $arguments=@('--smoke',"--data-dir=$folder")
  if($Development){$arguments=@('.')+$arguments}
  $proc=Start-Process -FilePath $exe -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $log -RedirectStandardError $err
  $record=Get-Content -LiteralPath $log -Raw
  if($proc.ExitCode -ne 0 -or $record -notmatch 'aiReady=false providers=0' -or $record -notmatch $expected) {
    throw "Failed $runName. See $log"
  }
  Write-Output "$runName passed"
}
Test-KestrelProfile 'clean' 'new-profile' 'schema=4'
$legacy=Join-Path $root 'legacy'
$null=New-Item -ItemType Directory -Path $legacy
[IO.File]::WriteAllText((Join-Path $legacy 'companion-settings.json'),'{"tts":{"enabled":false},"alwaysOn":{"enabled":false,"muted":false}}')
Test-KestrelProfile 'legacy' 'first-upgrade' 'settings.read=ok'
Test-KestrelProfile 'legacy' 'reopen' 'settings.read=ok'
$corrupt=Join-Path $root 'recovery'
$null=New-Item -ItemType Directory -Path $corrupt
$file=Join-Path $corrupt 'settings.json'
[IO.File]::WriteAllText($file,'{"invalid":')
Test-KestrelProfile 'recovery' 'bad-settings' 'settings.read=failed'
if([IO.File]::ReadAllText($file) -ne '{"invalid":'){throw 'Corrupt profile was overwritten.'}
if($Development){return}
$build=Get-Item '.\dist\Kestrel Setup 1.0.0.exe'
foreach($asset in @('hands_win.ps1','layout.ps1','voice_worker.py','mcp-client.js')) {
  if(!(Test-Path -LiteralPath (Join-Path '.\dist\win-unpacked\resources\app.asar.unpacked\src' $asset))){throw "Missing $asset"}
}
Write-Output "Setup bytes $($build.Length)"
Get-FileHash -LiteralPath $build.FullName -Algorithm SHA256 | Select-Object -ExpandProperty Hash
Get-AuthenticodeSignature -LiteralPath $build.FullName | Select-Object -ExpandProperty Status

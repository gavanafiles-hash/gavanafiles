param(
  [string]$SourceDir = "C:\Users\BALVIN\Downloads",
  [string]$ReadyDir = ".\ready-uploads",
  [string]$LogoPath = ".\public\favicon.png",
  [int]$IntervalSec = 5
)

$ffmpeg = "C:\Users\BALVIN\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffmpeg.exe"
if (-not (Test-Path $ffmpeg)) {
  $ffmpeg = "ffmpeg"
}

if (-not (Test-Path $LogoPath)) {
  Write-Host "Ntibashije kubona logo kuri: $LogoPath" -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Force -Path $ReadyDir | Out-Null
Write-Host "Auto-watch yatangiye: iragenzura '$SourceDir' buri masegonda $IntervalSec... (Kanda Ctrl+C guhagarika)" -ForegroundColor Yellow

while ($true) {
  Get-ChildItem -Path $SourceDir -File -ErrorAction SilentlyContinue | Where-Object {
    $_.Extension -match "(?i)\.(mp4|mkv|webm|mov)$" -and $_.BaseName -notlike "*_gavana*"
  } | ForEach-Object {
    $outFile = Join-Path $ReadyDir ($_.BaseName + "_gavana.mp4")
    if (-not (Test-Path $outFile)) {
      # Tegereza gato niba file ikiri gukorwaho download/copy
      $size1 = $_.Length
      Start-Sleep -Seconds 2
      $size2 = (Get-Item $_.FullName -ErrorAction SilentlyContinue).Length
      if ($size1 -gt 0 -and $size1 -eq $size2) {
        Write-Host "Haje video nshya: $($_.Name) — iri gushyirwaho logo..." -ForegroundColor Cyan
        & $ffmpeg -y -i $_.FullName -i $LogoPath `
          -filter_complex "[1:v]scale=96:-1,format=rgba,colorchannelmixer=aa=0.75[logo];[0:v][logo]overlay=W-w-24:24:format=auto" `
          -c:v h264_nvenc -cq 20 -c:a copy -movflags +faststart `
          $outFile
        if ($LASTEXITCODE -eq 0) {
          Write-Host "Byarangiye: $outFile" -ForegroundColor Green
        }
      }
    }
  }
  Start-Sleep -Seconds $IntervalSec
}

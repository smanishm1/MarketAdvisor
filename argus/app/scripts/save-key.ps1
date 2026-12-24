$ErrorActionPreference = 'Stop'
$folder = Join-Path $env:LOCALAPPDATA 'Argus'
$file = Join-Path $folder 'claude-key.dat'
Write-Host 'Connect the Claude analyst to Argus'
Write-Host ''
Write-Host 'Create an API key at https://platform.claude.com, then paste it here and press Enter.'
Write-Host 'Nothing appears as you paste. Leave it blank to remove a saved key.'
Write-Host ''
$secure = Read-Host 'Claude API key' -AsSecureString
if ($secure.Length -eq 0) {
  if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
  Write-Host 'No key is saved. Argus will use its fixed rules.'
} else {
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $file
  Write-Host 'Saved and encrypted for your Windows account. Argus will pick it up within a minute.'
}

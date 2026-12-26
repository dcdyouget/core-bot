param([Parameter(Mandatory)][string]$Archive,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Sha,
      [Parameter(Mandatory)][string]$Build)
$ErrorActionPreference='Stop'
$base=Join-Path $env:USERPROFILE PaseoPlugins
if ((Get-Item -LiteralPath $base).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'redirected parent' }
$dest=Join-Path $base ('CB-live-'+$Sha.Substring(0,12))
$codex=Join-Path $env:LOCALAPPDATA 'Programs\OpenAI\Codex\bin\codex.exe'
if (!(Test-Path -LiteralPath $codex -PathType Leaf)) { throw 'native binary missing' }
if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $Sha) { throw 'wrong archive' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($Archive)
try {
  $seen=@{}
  foreach ($entry in $zip.Entries) {
    $name=$entry.FullName.TrimEnd('/')
    if ($name -cnotmatch '^core-bot(/[a-zA-Z0-9._@+-]+)*$' -or $name -match '(^|/)(\.+|node_modules|con|prn|aux|nul|com\d|lpt\d)(/|$)' -or $name -match '\.(/|$)' -or $seen.ContainsKey($name) -or (($entry.ExternalAttributes -band 0xF0000000L) -eq 0xA0000000L)) {throw 'unsafe entry'}
    $seen[$name]=$true
  }
  $null=New-Item -ItemType Directory -Path $dest
  $me=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl=Get-Acl -LiteralPath $dest
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  Set-Acl -LiteralPath $dest -AclObject $acl
  $acl=Get-Acl -LiteralPath $dest
  $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
  if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $me.Value -or $rules[0].AccessControlType -ne 'Allow') {throw 'ACL mismatch'}
  [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,$dest)
} finally { $zip.Dispose() }
$root=Join-Path $dest 'core-bot'
$npm=(Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
Push-Location $root
try {
  & node $PSScriptRoot\verify.mjs $Sha $Build
  if ($LASTEXITCODE) {throw 'integrity'}
  & $npm ci --offline --ignore-scripts --no-audit --no-fund --logs-max=0
  if ($LASTEXITCODE) {throw 'offline cache'}
  & node node_modules/typescript/bin/tsc --noEmit
  if ($LASTEXITCODE) {throw 'types'}
  & node $PSScriptRoot\verify.mjs $Sha $Build receipt
  if ($LASTEXITCODE) {throw 'receipt'}
} finally { Pop-Location }

param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Sha)
$ErrorActionPreference='Stop'
$base=Join-Path $env:USERPROFILE '.paseo'
if ((Get-Item -LiteralPath $base -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'redirected parent'}
$dest=Join-Path $base ('CB-live-backup-'+$Sha.Substring(0,12))
  $null=New-Item -ItemType Directory -Path $dest
  $me=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl=Get-Acl -LiteralPath $dest
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  Set-Acl -LiteralPath $dest -AclObject $acl
  $acl=Get-Acl -LiteralPath $dest
  $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
  if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $me.Value -or $rules[0].AccessControlType -ne 'Allow') {throw 'ACL mismatch'}

$env:CB_RC23_PRIVATE_DEST=$dest
try {
  & node "$PSScriptRoot\backup.mjs" $Sha
  if ($LASTEXITCODE) { throw 'backup verification failed' }
} finally { Remove-Item Env:CB_RC23_PRIVATE_DEST }

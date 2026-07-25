# Exports the TD corporate CA certs from the Windows trust store to data\corp-ca.pem
# so Node can validate the SASE-intercepted TLS connection to VRChat *securely*
# (same trust the OS/browser already has — no verification disabled).
$ErrorActionPreference = 'Stop'
$names = @('TDRootCA_Prod', 'TDPolicyCA_Prod')
$stores = @('Cert:\LocalMachine\Root', 'Cert:\LocalMachine\CA', 'Cert:\CurrentUser\Root', 'Cert:\CurrentUser\CA')
$found = @()
foreach ($s in $stores) {
  try {
    Get-ChildItem $s | ForEach-Object {
      $cert = $_
      foreach ($n in $names) {
        if ($cert.Subject -like "*$n*") { $found += $cert }
      }
    }
  } catch {}
}
$found = $found | Sort-Object -Property Thumbprint -Unique
if ($found.Count -eq 0) { Write-Output 'NO CERTS FOUND'; exit 1 }

$sb = New-Object System.Text.StringBuilder
foreach ($c in $found) {
  $b64 = [Convert]::ToBase64String($c.RawData, 'InsertLineBreaks')
  [void]$sb.AppendLine('# ' + $c.Subject)
  [void]$sb.AppendLine('-----BEGIN CERTIFICATE-----')
  [void]$sb.AppendLine($b64)
  [void]$sb.AppendLine('-----END CERTIFICATE-----')
}
New-Item -ItemType Directory -Force -Path .\data | Out-Null
Set-Content -Path .\data\corp-ca.pem -Value $sb.ToString() -Encoding ascii
Write-Output ('WROTE ' + $found.Count + ' cert(s) to data\corp-ca.pem')
$found | ForEach-Object { Write-Output (' - ' + $_.Subject) }

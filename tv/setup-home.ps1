param([Parameter(Mandatory)][ipaddress]$Computer,[Parameter(Mandatory)][ipaddress]$Television)
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot\.."
foreach ($address in @($Computer,$Television)){
 if($address.ToString() -notmatch '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)'){throw 'Use private IPv4 addresses'}
}
New-Item -ItemType Directory -Force data | Out-Null
if(Test-Path data/tv-host.json){throw "Home configuration exists. Preserve the existing certificate."}
$rsa=[System.Security.Cryptography.RSA]::Create(3072)
$request=[System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=SnowDay Home',$rsa,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
$names=[System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$names.AddIpAddress($Computer)
$names.AddIpAddress([ipaddress]::Loopback)
$request.CertificateExtensions.Add($names.Build())
$cert=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-10),[DateTimeOffset]::UtcNow.AddYears(2))
$cert.ExportCertificatePem() | Set-Content data/tv-host.pem -Encoding ascii
$rsa.ExportPkcs8PrivateKeyPem() | Set-Content data/tv-host.key -Encoding ascii
@{host=$Computer.ToString();clients=@($Television.ToString())} | ConvertTo-Json | Set-Content data/tv-host.json

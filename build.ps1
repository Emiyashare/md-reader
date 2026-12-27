# Builds MD Reader into dist\MdReader, and with -Zip also dist\MdReader-<version>.zip.
# Needs nothing but Windows: the compiler is the one in .NET Framework 4, the WebView2 SDK comes from nuget.org once.
param([switch]$Zip)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot; $src = "$root\src"; $out = "$root\dist\MdReader"; $sdk = "$root\packages\webview2"
$sdkVersion = '1.0.4443.33'; $sdkHash = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'

if (-not (Test-Path "$sdk\LICENSE.txt")) {
    New-Item -ItemType Directory -Force "$root\packages" | Out-Null
    [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$sdkVersion" -OutFile "$sdk.zip" -UseBasicParsing
    if ((Get-FileHash "$sdk.zip" -Algorithm SHA256).Hash -ne $sdkHash) { throw "The WebView2 SDK download does not match the expected checksum." }
    Expand-Archive "$sdk.zip" $sdk -Force
}

New-Item -ItemType Directory -Force "$out\ui", "$out\licenses" | Out-Null
$dll = "$sdk\lib\net462"
Copy-Item "$dll\Microsoft.Web.WebView2.Core.dll", "$dll\Microsoft.Web.WebView2.WinForms.dll", "$sdk\runtimes\win-x64\native\WebView2Loader.dll" $out -Force
Copy-Item "$root\ui\*" "$out\ui" -Force
Copy-Item "$root\LICENSE", "$root\THIRD-PARTY.md" "$out\licenses" -Force
Copy-Item "$sdk\LICENSE.txt" "$out\licenses\WebView2.txt" -Force

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$out\MdReader.exe" "/win32icon:$src\app.ico" "/resource:$src\app.ico,app.ico" `
    "/win32manifest:$src\app.manifest" "/r:$out\Microsoft.Web.WebView2.Core.dll" "/r:$out\Microsoft.Web.WebView2.WinForms.dll" /r:System.Web.Extensions.dll "$src\*.cs"
if ($LASTEXITCODE) { throw 'The compiler reported errors.' }

if ($Zip) {
    $version = [Diagnostics.FileVersionInfo]::GetVersionInfo("$out\MdReader.exe").FileVersion -replace '\.0$', ''
    $file = "$root\dist\MdReader-$version.zip"
    if (Test-Path $file) { Remove-Item $file }
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::Open($file, 'Create')
    # not "data": it holds copies of documents once the program has been started from here
    Get-ChildItem $out -Recurse -File | Where-Object { $_.FullName -notlike "$out\data\*" } | ForEach-Object {
        $name = ('MdReader' + $_.FullName.Substring($out.Length)).Replace('\', '/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $name)
    }
    $archive.Dispose()
    Write-Output "dist\MdReader-$version.zip"
}
Write-Output 'dist\MdReader\MdReader.exe'

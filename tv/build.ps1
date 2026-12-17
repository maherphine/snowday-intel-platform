$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot\.."
$sdk = if ($env:ANDROID_HOME) {$env:ANDROID_HOME} else {"C:\Program Files (x86)\Android\android-sdk"}
$tools="$sdk\build-tools\35.0.1"
$android="$sdk\platforms\android-36\android.jar"
$build="$PWD\tv\build"
function Check-Tool { if ($LASTEXITCODE -ne 0) { throw "Build command failed: $LASTEXITCODE" } }
New-Item -ItemType Directory -Force "$build\assets","$build\classes","$build\res\drawable-nodpi","$PWD\data" | Out-Null
Copy-Item tv/index.html,tv/tv.mjs,tv/standalone.mjs,public/display.css,public/conditions.mjs,public/sky.mjs,public/crawl.mjs,public/road-map.mjs "$build\assets"
if(Test-Path data/tv-host.json){
 Copy-Item data/tv-host.pem "$build\assets\home.pem"
 (Get-Content data/tv-host.json -Raw | ConvertFrom-Json).host | Set-Content "$build\assets\home.txt" -Encoding ascii
}elseif(Test-Path "$build\assets\home.pem"){throw "Use a clean build directory for a standalone-only build."}
node tv/pack.mjs
Check-Tool
Add-Type -AssemblyName System.Drawing
foreach($name in 'banner','snow'){
 $w=if($name -eq 'banner'){320}else{180}
 $image=[Drawing.Bitmap]::new($w,180)
 $g=[Drawing.Graphics]::FromImage($image)
 $g.Clear([Drawing.Color]::FromArgb(11,30,48))
 $g.TextRenderingHint='AntiAliasGridFit'
 $g.DrawString([char]0x2744,[Drawing.Font]::new("Segoe UI Symbol",78),[Drawing.Brushes]::Turquoise,18,17)
 if($w -eq 320){$g.DrawString("SnowDay"+[Environment]::NewLine+"Intel",[Drawing.Font]::new("Segoe UI",26,[Drawing.FontStyle]::Bold),[Drawing.Brushes]::White,139,40)}
 $image.Save("$build\res\drawable-nodpi\$name.png",[Drawing.Imaging.ImageFormat]::Png)
 $g.Dispose()
 $image.Dispose()
}
& "$tools\aapt2.exe" compile --dir "$build\res" -o "$build\res.zip"
Check-Tool
& "$tools\aapt2.exe" link -I "$android" --manifest tv/AndroidManifest.xml -A "$build\assets" -o "$build\unsigned.apk" "$build\res.zip"
Check-Tool
javac --release 11 -classpath "$android" -d "$build\classes" tv/Main.java
Check-Tool
jar cf "$build\main.jar" -C "$build\classes" .
Check-Tool
& "$tools\d8.bat" --lib "$android" --min-api 28 --output "$build" "$build\main.jar"
Check-Tool
jar uf "$build\unsigned.apk" -C "$build" classes.dex
Check-Tool
& "$tools\zipalign.exe" -f 4 "$build\unsigned.apk" "$build\aligned.apk"
Check-Tool
$key="$PWD\data\tv-signing.p12"
$pw="$PWD\data\tv-signing.pass"
if(!(Test-Path $key)){
 [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content $pw -Encoding ascii
 keytool -genkeypair -alias localtv -keystore $key -storepass:file $pw -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=SnowDay Local TV"
 Check-Tool
}
& "$tools\apksigner.bat" sign --ks $key --ks-pass "file:$pw" --out "$build\SnowDay-TV.apk" "$build\aligned.apk"
Check-Tool
& "$tools\apksigner.bat" verify --verbose "$build\SnowDay-TV.apk"
Check-Tool
Get-FileHash "$build\SnowDay-TV.apk"

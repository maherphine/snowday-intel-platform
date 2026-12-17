# Android TV client

Open http://127.0.0.1:8091/?tv with the local server running to preview the TV layout. Use the arrow keys to move between screens and Space to pause rotation.

For a standalone build, use a clean checkout on Windows with PowerShell 7, Node 24, a JDK, Android SDK platform 36 and build tools 35.0.1. Set ANDROID_HOME and run `pwsh -File tv/build.ps1` from the repository root. The build generates local signing material in data/ and writes tv/build/SnowDay-TV.apk. Keep both directories private. A configured home build may embed host details and a certificate.

The TV client needs Android TV OS 9+ with a current WebView. The [preview](../media/tv.png) uses the web renderer with a simulated clock and fixture weather. No signed binary is distributed.

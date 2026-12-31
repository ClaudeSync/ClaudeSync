@echo off
rem Builds ClaudeSync.exe on a Windows PC that has no programming tools yet.
rem Everything it downloads stays in one folder, which can be deleted afterwards.
setlocal
title Building ClaudeSync
cd /d "%~dp0"
if not exist Cargo.toml goto notextracted

rem The compiler cannot handle a folder with a space in its name, so this is not in the user's folder.
if not defined CLAUDESYNC_BUILD set "CLAUDESYNC_BUILD=%SystemDrive%\ClaudeSyncBuild"
set "T=%CLAUDESYNC_BUILD%"
if not exist "%T%\" mkdir "%T%"
if not exist "%T%\" goto nofolder

rem Keep tools and settings that may already be on this PC out of it.
set "RUSTUP_HOME=%T%\rustup"
set "CARGO_HOME=%T%\cargo"
set "CARGO_TARGET_DIR=%T%\target"
set "RUSTUP_INIT_SKIP_EXISTENCE_CHECKS=yes"
set "RUSTUP_TOOLCHAIN="
set "RUSTFLAGS="
set "CC="
set "CFLAGS="
set "PATH=%T%\cargo\bin;%T%\mingw64\bin;%SystemRoot%\System32;%SystemRoot%"

set "RUST=1.101.0"
set "RUSTUP_URL=https://static.rust-lang.org/rustup/archive/1.29.3/x86_64-pc-windows-gnu/rustup-init.exe"
set "RUSTUP_SHA=f6289656ce42e1099f3cbc6f10ef6321dfde54773faf599dd36fd3b1f07d9103"
set "GCC_URL=https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-msvcrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64msvcrt-14.0.0-r3.zip"
set "GCC_SHA=62af32ea58acdea1318ea5dd8eb7017eaee694dd40b269d52a59c769dcfefb82"

echo.
echo [1/4] C compiler
if exist "%T%\gcc-ready.txt" goto rust
call :fetch "%GCC_URL%" "%T%\mingw.zip" %GCC_SHA%
if errorlevel 1 goto nodownload
echo       Unpacking, this takes a few minutes...
tar.exe -xf "%T%\mingw.zip" -C "%T%"
if errorlevel 1 goto failed
echo ok> "%T%\gcc-ready.txt"
del "%T%\mingw.zip"

:rust
echo [2/4] Rust %RUST%
if exist "%T%\rust-ready.txt" goto build
call :fetch "%RUSTUP_URL%" "%T%\rustup-init.exe" %RUSTUP_SHA%
if errorlevel 1 goto nodownload
"%T%\rustup-init.exe" -y -q --no-modify-path --profile minimal --default-host x86_64-pc-windows-gnu --default-toolchain %RUST%
if errorlevel 1 goto failed
echo ok> "%T%\rust-ready.txt"

:build
echo [3/4] Building, this is the long part...
rem This compiler adds a manifest of its own, but a program may only have one and ClaudeSync brings it.
if exist "%T%\mingw64\x86_64-w64-mingw32\lib\default-manifest.o" del "%T%\mingw64\x86_64-w64-mingw32\lib\default-manifest.o"
cargo build --release --locked --target x86_64-pc-windows-gnu
if errorlevel 1 goto failed

echo [4/4] Copying
copy /y "%T%\target\x86_64-pc-windows-gnu\release\claudesync.exe" "%~dp0ClaudeSync.exe" >nul
if errorlevel 1 goto nocopy
echo.
echo Done. Your app is here:
echo   %~dp0ClaudeSync.exe
echo.
echo The tools are no longer needed. To get the disk space back:
echo   rmdir /s /q "%T%"
echo.
pause
exit /b 0

rem :fetch url file sha256
:fetch
if not exist "%~2" curl.exe -fL --retry 5 -o "%~2.part" "%~1"
if not exist "%~2" if errorlevel 1 exit /b 1
if not exist "%~2" move /y "%~2.part" "%~2" >nul
certutil.exe -hashfile "%~2" SHA256 | findstr.exe /i "%~3" >nul
if not errorlevel 1 exit /b 0
echo       The downloaded file is damaged or was changed. It has been removed.
del "%~2"
exit /b 1

:notextracted
echo Please extract the whole zip file first: right-click it, then "Extract All".
goto stop
:nofolder
echo Could not create the folder %T%.
echo Choose another one without spaces, for example:  set CLAUDESYNC_BUILD=D:\ClaudeSyncBuild
echo Then run build.cmd again in this same window.
goto stop
:nodownload
echo.
echo The download did not work. Check the internet connection, then run build.cmd again.
goto stop
:nocopy
echo Could not replace ClaudeSync.exe. Close ClaudeSync, then run build.cmd again.
goto stop
:failed
echo.
echo Something went wrong. The lines above say what. You can run build.cmd again; it continues where it stopped.
:stop
echo.
pause
exit /b 1

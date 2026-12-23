# Builds the preset validator against the plug-in's core sources (read in place, never changed).
# Output: build\validator\Release\moogy_preset_validator.exe
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) { throw "CMake is not on PATH. Install CMake 3.22+ (or use the one from Visual Studio)." }
cmake -S (Join-Path $here "validator") -B (Join-Path $here "build\validator")
if ($LASTEXITCODE -ne 0) { throw "cmake configure failed" }
cmake --build (Join-Path $here "build\validator") --config Release
if ($LASTEXITCODE -ne 0) { throw "cmake build failed" }
& (Join-Path $here "build\validator\Release\moogy_preset_validator.exe") --version

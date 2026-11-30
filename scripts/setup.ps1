$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $venvPython = Join-Path (Get-Location).Path '.venv/Scripts/python.exe'
    if (-not (Test-Path -LiteralPath $venvPython)) {
        if (-not (Get-Command py -ErrorAction SilentlyContinue)) {
            throw 'Install Python 3.12 or 3.11 with the Windows Python launcher.'
        }
        & py -3.12 -m venv .venv
        if ($LASTEXITCODE -ne 0) {
            & py -3.11 -m venv .venv
            if ($LASTEXITCODE -ne 0) { throw 'Could not create .venv with Python 3.12 or 3.11.' }
        }
    }

    & $venvPython -m pip install -r requirements.txt -r requirements-dev.txt
    if ($LASTEXITCODE -ne 0) { throw 'Could not install dependencies.' }
    if (-not (Test-Path -LiteralPath '.env')) {
        Copy-Item -LiteralPath '.env.example' -Destination '.env'
    }
} finally {
    Pop-Location
}

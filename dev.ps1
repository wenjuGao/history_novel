Push-Location -LiteralPath $PSScriptRoot
try {
    & npm.cmd run dev -- @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

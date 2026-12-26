# Keep the application in this console so Ctrl+C also reaches the HTTP server.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Test-RelayNode([string]$Executable) {
    if (-not (Test-Path -LiteralPath $Executable -PathType Leaf)) { return $false }
    $version = & $Executable --version
    return ($LASTEXITCODE -eq 0 -and $version -match '^v([0-9]+)\.' -and [int]$Matches[1] -ge 24)
}

function Find-RelayNode {
    $portable = Join-Path (Get-Location).Path 'runtime\node.exe'
    if (Test-RelayNode $portable) { return $portable }
    foreach ($command in (Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        if (Test-RelayNode $command.Source) { return $command.Source }
    }
    if (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue) {
        $bundles = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue |
            Sort-Object -Property { [version]$_.Version } -Descending
        foreach ($bundle in $bundles) {
            $executable = Join-Path $bundle.InstallLocation 'dependencies\node\bin\node.exe'
            if (Test-RelayNode $executable) { return $executable }
        }
    }
}

$node = Find-RelayNode
if (-not $node) {
    Write-Host 'Relay requires Node.js 24 or newer. Install it from https://nodejs.org/ and try again.'
    exit 1
}
$env:PATH = (Split-Path -Parent $node) + ';' + $env:PATH

# The bootstrap uses only built-in Node modules. It imports the server in the
# same foreground process and opens the browser only after a successful check.
$bootstrap = @'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { spawn } from 'node:child_process'

const file = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}
const port = Number((process.env.RELAY_PORT ?? file.RELAY_PORT) || 4317)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid RELAY_PORT.')
const url = 'http://127.0.0.1:' + port + '/'
async function ready() {
    try {
        const response = await fetch(url + 'api/health', { redirect: 'error', signal: AbortSignal.timeout(1000) })
        return response.ok && (await response.json()).app === 'relay'
    } catch { return false }
}

if (await ready()) {
    console.log('Relay is already running at ' + url)
} else {
    if (!existsSync('build/server/index.js') || !existsSync('dist/index.html')) process.exit(42)
    console.log('Keep this window open. Press Ctrl+C to stop Relay.')
    await import('./build/server/index.js')
    for (let attempt = 0; !(await ready()); attempt++) {
        if (attempt >= 60) {
            console.error('Relay did not respond at ' + url)
            process.exit(1)
        }
        await wait(150)
    }
}
if (process.env.RELAY_NO_BROWSER !== '1') {
    const browser = spawn(process.env.SystemRoot + '/System32/rundll32.exe',
        ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', windowsHide: true })
    browser.on('error', () => console.log('Open ' + url + ' in a browser.'))
    browser.unref()
}
'@

& $node --input-type=module -e $bootstrap
if ($LASTEXITCODE -ne 42) { exit $LASTEXITCODE }

# A source-only checkout needs one dependency installation and build.
Write-Host 'No prebuilt app found. The first build downloads dependencies using npm ci, then runs npm run build.'
if (-not (Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue)) {
    Write-Host 'Install Node.js 24 with npm from https://nodejs.org/ or use the prebuilt Relay package.'
    exit 1
}
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $node --input-type=module -e $bootstrap
exit $LASTEXITCODE

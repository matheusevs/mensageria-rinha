# Inicia o Grafana local com a fonte de dados e o dashboard provisionados.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot '..\prometheus\iniciar-windows.ps1')

$dir = Join-Path $env:LOCALAPPDATA 'mensageria-monitoramento'
$grafanaDir = Get-ChildItem -LiteralPath $dir -Directory -Filter 'grafana*' |
    Where-Object {
        (Test-Path (Join-Path $_.FullName 'bin\grafana-server.exe')) -or
        (Test-Path (Join-Path $_.FullName 'bin\grafana.exe'))
    } | Select-Object -First 1
if (-not $grafanaDir) {
    throw "Grafana não encontrado em $dir."
}

if (-not (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) {
    $homeGrafana = $grafanaDir.FullName
    $provisioning = Join-Path $homeGrafana 'conf\provisioning'
    $dashboards = Join-Path $homeGrafana 'dashboards'
    New-Item -ItemType Directory -Path (Join-Path $provisioning 'datasources'),(Join-Path $provisioning 'dashboards'),$dashboards -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'provisioning\datasources\prometheus.yml') -Destination (Join-Path $provisioning 'datasources\prometheus.yml')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'provisioning\dashboards\mensageria.yml') -Destination (Join-Path $provisioning 'dashboards\mensageria.yml')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'dashboards\mensageria.json') -Destination (Join-Path $dashboards 'mensageria.json')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'custom.ini') -Destination (Join-Path $homeGrafana 'conf\custom.ini')
    $env:GRAFANA_DASHBOARDS_PATH = $dashboards
    $executavel = Join-Path $homeGrafana 'bin\grafana-server.exe'
    $argumentos = @('--config=conf/custom.ini')
    if (-not (Test-Path -LiteralPath $executavel)) {
        $executavel = Join-Path $homeGrafana 'bin\grafana.exe'
        $argumentos = @('server', '--config=conf/custom.ini')
    }
    Start-Process -FilePath $executavel -ArgumentList $argumentos -WorkingDirectory $homeGrafana -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $dir 'grafana-out.log') `
        -RedirectStandardError (Join-Path $dir 'grafana-error.log')
}

Write-Host 'Grafana: http://127.0.0.1:3000/d/mensageria-infra/mensageria-c2b7-monitoramento'

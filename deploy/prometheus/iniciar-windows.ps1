# Inicia o Prometheus instalado no Windows e os túneis SSH para os exporters.
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'mensageria-monitoramento'
$prometheusDir = Join-Path $dir 'prometheus-3.17.0.windows-amd64'
$prometheus = Join-Path $prometheusDir 'prometheus.exe'
if (-not (Test-Path -LiteralPath $prometheus)) {
    throw "Prometheus não encontrado em $prometheus."
}

$ssh = (Get-Command ssh.exe).Source
$tuneis = @(
    @{
        Nome = 'vm1'
        Ip = '192.168.0.99'
        Alias = '192.168.0.224'
        Portas = @(19101, 14040)
        Remotas = @(9100, 4040)
    },
    @{
        Nome = 'vm2'
        Ip = '192.168.0.101'
        Alias = '192.168.0.117'
        Portas = @(19102, 19187)
        Remotas = @(9100, 9187)
    }
)

foreach ($tunel in $tuneis) {
    $ouvintes = @(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $tunel.Portas -State Listen -ErrorAction SilentlyContinue)
    if ($ouvintes.Count -eq $tunel.Portas.Count) {
        Write-Host "Túnel $($tunel.Nome) já possui as portas abertas."
        continue
    }
    if ($ouvintes.Count -ne 0) {
        throw "Porta do túnel $($tunel.Nome) já ocupada parcialmente."
    }
    $argumentos = @(
        '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', "HostKeyAlias=$($tunel.Alias)", '-o', 'ExitOnForwardFailure=yes',
        '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=15'
    )
    for ($i = 0; $i -lt $tunel.Portas.Count; $i++) {
        $argumentos += @('-L', "127.0.0.1:$($tunel.Portas[$i]):127.0.0.1:$($tunel.Remotas[$i])")
    }
    $argumentos += @("matheus@$($tunel.Ip)", 'sleep', 'infinity')
    Start-Process -FilePath $ssh -ArgumentList $argumentos -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $dir "ssh-$($tunel.Nome)-out.log") `
        -RedirectStandardError (Join-Path $dir "ssh-$($tunel.Nome).log")
}

if (-not (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 9090 -State Listen -ErrorAction SilentlyContinue)) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'prometheus.yml') -Destination (Join-Path $dir 'prometheus.yml')
    Start-Process -FilePath $prometheus -WorkingDirectory $prometheusDir -WindowStyle Hidden `
        -ArgumentList '--config.file=../prometheus.yml','--storage.tsdb.path=../data','--storage.tsdb.retention.time=7d','--web.listen-address=127.0.0.1:9090','--web.external-url=http://127.0.0.1:9090' `
        -RedirectStandardOutput (Join-Path $dir 'prometheus-out.log') `
        -RedirectStandardError (Join-Path $dir 'prometheus-error.log')
}

Write-Host 'Prometheus: http://localhost:9090'
Write-Host 'Exporters: http://localhost:9090/targets'

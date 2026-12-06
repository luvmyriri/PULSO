param(
    [string]$Project = "pulso",
    [string]$Config = "dev",
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command doppler -ErrorAction SilentlyContinue)) {
    Write-Error "Doppler CLI not found. Install it with 'winget install Doppler.doppler', restart PowerShell, then run 'doppler login'."
    exit 1
}

$rawJson = & doppler secrets download --project $Project --config $Config --no-file --format json 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to download Doppler secrets for project '$Project' config '$Config'. Ensure you ran 'doppler login' and have access to this config."
    exit $LASTEXITCODE
}

$secrets = $rawJson | ConvertFrom-Json
if ($null -eq $secrets) {
    Write-Error "Doppler returned an empty secrets payload."
    exit 1
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Format-EnvValue {
    param([AllowNull()][string]$Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -match '[\s#"''`$\r\n=]' -or $Value -eq '') {
        $escaped = $Value.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n')
        return '"' + $escaped + '"'
    }
    return $Value
}

$postgresEntries = [System.Collections.Generic.SortedDictionary[string, string]]::new()
$frontendEntries = [System.Collections.Generic.SortedDictionary[string, string]]::new()
$backendEntries  = [System.Collections.Generic.SortedDictionary[string, string]]::new()

foreach ($prop in $secrets.PSObject.Properties) {
    $key = [string]$prop.Name
    $val = [string]$prop.Value
    if ($key -like "DOPPLER_*") {
        continue
    }
    if ($key -like "POSTGRES_*") {
        $postgresEntries[$key] = $val
    } elseif ($key -like "VITE_*") {
        $frontendEntries[$key] = $val
    } else {
        $backendEntries[$key] = $val
    }
}

$targets = @(
    @{ Path = (Join-Path $repoRoot ".env");          Label = ".env";          Map = $postgresEntries },
    @{ Path = (Join-Path $repoRoot "frontend/.env"); Label = "frontend/.env"; Map = $frontendEntries },
    @{ Path = (Join-Path $repoRoot "backend/.env");  Label = "backend/.env";  Map = $backendEntries  }
)

foreach ($target in $targets) {
    $count = $target.Map.Count
    $keysList = ($target.Map.Keys -join ", ")
    if ($count -eq 0) {
        Write-Output "Skipping $($target.Label) (0 matching keys in $Project/$Config)."
        continue
    }
    if ($DryRun) {
        Write-Output "[DryRun] Would write $count key(s) to $($target.Label): $keysList"
        continue
    }
    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add("# Synced from Doppler ($Project / $Config) by scripts/sync-doppler-env.ps1")
    foreach ($kv in $target.Map.GetEnumerator()) {
        $lines.Add("$($kv.Key)=$(Format-EnvValue $kv.Value)")
    }
    $content = ($lines -join "`n") + "`n"
    [System.IO.File]::WriteAllText($target.Path, $content, $utf8NoBom)
    Write-Output "Synced $count key(s) to $($target.Label)."
}

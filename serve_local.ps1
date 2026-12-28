param(
    [Parameter(Mandatory = $true)]
    [string]$Root,
    [int]$StartPort = 3000,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

$rootFull = [System.IO.Path]::GetFullPath($Root)
if (-not $rootFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $rootFull = $rootFull + [System.IO.Path]::DirectorySeparatorChar
}

if (-not (Test-Path (Join-Path $rootFull 'index.html'))) {
    Write-Host "[ERROR] Could not find index.html in: $rootFull" -ForegroundColor Red
    exit 1
}

$mimeTypes = @{
    '.html'    = 'text/html; charset=utf-8'
    '.htm'     = 'text/html; charset=utf-8'
    '.js'      = 'text/javascript; charset=utf-8'
    '.mjs'     = 'text/javascript; charset=utf-8'
    '.css'     = 'text/css; charset=utf-8'
    '.json'    = 'application/json; charset=utf-8'
    '.geojson' = 'application/geo+json; charset=utf-8'
    '.png'     = 'image/png'
    '.jpg'     = 'image/jpeg'
    '.jpeg'    = 'image/jpeg'
    '.gif'     = 'image/gif'
    '.svg'     = 'image/svg+xml'
    '.ico'     = 'image/x-icon'
    '.webp'    = 'image/webp'
    '.woff'    = 'font/woff'
    '.woff2'   = 'font/woff2'
    '.ttf'     = 'font/ttf'
    '.txt'     = 'text/plain; charset=utf-8'
    '.csv'     = 'text/csv; charset=utf-8'
    '.xml'     = 'application/xml; charset=utf-8'
}

$listener = $null
$port = $StartPort
for ($p = $StartPort; $p -le ($StartPort + 20); $p++) {
    try {
        $candidate = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $candidate.Start(64)
        $listener = $candidate
        $port = $p
        break
    } catch {
        # Port already in use; try the next one
    }
}

if ($null -eq $listener) {
    Write-Host "[ERROR] Could not bind a local port between $StartPort and $($StartPort + 20)." -ForegroundColor Red
    exit 1
}

$url = "http://127.0.0.1:$port/"
Write-Host "Serving BasinWatch Desktop from: $rootFull" -ForegroundColor Cyan
Write-Host "Local URL: $url" -ForegroundColor Green
Write-Host "No Node.js or extra software required (using built-in Windows PowerShell)."
Write-Host "Keep this window open while using the portal. Press Ctrl+C to stop."
Write-Host ""

if (-not $NoBrowser) {
    try {
        Start-Process $url | Out-Null
    } catch {
        Write-Host "Open this URL in your browser: $url"
    }
}

function Send-Response {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$ContentType,
        [byte[]]$Body,
        [string]$CacheControl = 'no-cache'
    )
    $headerText = "HTTP/1.1 $StatusCode $StatusText`r`n" +
                  "Content-Type: $ContentType`r`n" +
                  "Content-Length: $($Body.Length)`r`n" +
                  "Cache-Control: $CacheControl`r`n" +
                  "X-Content-Type-Options: nosniff`r`n" +
                  "Connection: close`r`n`r`n"
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerText)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
    $Stream.Flush()
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 2000
            $client.SendTimeout = 5000
            $stream = $client.GetStream()
            $buffer = New-Object byte[] 8192
            $bytesRead = $stream.Read($buffer, 0, $buffer.Length)
            if ($bytesRead -le 0) {
                continue
            }

            $requestText = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $bytesRead)
            $firstLine = ($requestText -split "`r`n", 2)[0]
            $parts = $firstLine -split ' '
            if ($parts.Length -lt 2) {
                continue
            }

            $method = $parts[0].ToUpperInvariant()
            $rawTarget = $parts[1]
            $pathOnly = ($rawTarget -split '\?', 2)[0]
            $decodedPath = [System.Uri]::UnescapeDataString($pathOnly)

            if ($method -ne 'GET' -and $method -ne 'HEAD') {
                $msg = [System.Text.Encoding]::UTF8.GetBytes('Method Not Allowed')
                Send-Response -Stream $stream -StatusCode 405 -StatusText 'Method Not Allowed' -ContentType 'text/plain; charset=utf-8' -Body $msg
                continue
            }

            if ($decodedPath -eq '/' -or [string]::IsNullOrWhiteSpace($decodedPath)) {
                $relative = 'index.html'
            } else {
                $relative = $decodedPath.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar)
            }

            $candidatePath = [System.IO.Path]::GetFullPath((Join-Path $rootFull $relative))
            if (-not $candidatePath.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
                $msg = [System.Text.Encoding]::UTF8.GetBytes('Forbidden')
                Send-Response -Stream $stream -StatusCode 403 -StatusText 'Forbidden' -ContentType 'text/plain; charset=utf-8' -Body $msg
                continue
            }

            if (-not (Test-Path -LiteralPath $candidatePath -PathType Leaf)) {
                if ([string]::IsNullOrEmpty([System.IO.Path]::GetExtension($candidatePath))) {
                    $candidatePath = Join-Path $rootFull 'index.html'
                } else {
                    $msg = [System.Text.Encoding]::UTF8.GetBytes('Not Found')
                    Send-Response -Stream $stream -StatusCode 404 -StatusText 'Not Found' -ContentType 'text/plain; charset=utf-8' -Body $msg
                    continue
                }
            }

            $ext = [System.IO.Path]::GetExtension($candidatePath).ToLowerInvariant()
            $contentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { 'application/octet-stream' }
            $cacheControl = if ($ext -eq '.html') { 'no-cache' } else { 'public, max-age=3600' }
            $body = if ($method -eq 'HEAD') { New-Object byte[] 0 } else { [System.IO.File]::ReadAllBytes($candidatePath) }

            Send-Response -Stream $stream -StatusCode 200 -StatusText 'OK' -ContentType $contentType -Body $body -CacheControl $cacheControl
        } catch {
            # Ignore speculative preconnects and aborted browser sockets
        } finally {
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
}

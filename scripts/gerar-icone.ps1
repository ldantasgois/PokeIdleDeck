<#
.SYNOPSIS
  Desenha o ícone do PokeIdleDeck (src/PokeIdleDeck/app.ico) e uma prévia em PNG.

.DESCRIPTION
  Cada tamanho é desenhado do zero (não reduzido de um grande), para ficar nítido no 16x16 da
  barra de tarefas. O .ico guarda cada tamanho como PNG, como o Windows aceita desde o Vista.
#>
param(
    [string]$Saida = (Join-Path $PSScriptRoot '..\src\PokeIdleDeck\app.ico'),
    [string]$Previa = (Join-Path $PSScriptRoot '..\docs\icone.png')
)

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

function New-RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $d = [Math]::Min($r * 2, [Math]::Min($w, $h))
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    $p
}

function New-Icone([int]$n) {
    $bmp = [System.Drawing.Bitmap]::new($n, $n, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.PixelOffsetMode = 'HighQuality'
    $g.Clear([System.Drawing.Color]::Transparent)
    $u = $n / 256.0   # tudo desenhado numa grade de 256 e escalado

    # Fundo: quadrado arredondado roxo, com degradê de cima para baixo.
    $fundo = New-RoundRect (8*$u) (8*$u) (240*$u) (240*$u) (52*$u)
    $grad = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        [System.Drawing.PointF]::new(0, 8*$u), [System.Drawing.PointF]::new(0, 248*$u),
        [System.Drawing.Color]::FromArgb(255, 132, 98, 246), [System.Drawing.Color]::FromArgb(255, 62, 38, 158))
    $g.FillPath($grad, $fundo)

    # As 4 contas do deck: colunas em pé, atrás da bola (somem nos tamanhos minúsculos).
    if ($n -ge 24) {
        $coluna = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(70, 255, 255, 255))
        for ($i = 0; $i -lt 4; $i++) {
            $x = (36 + $i * 48) * $u
            $c = New-RoundRect $x (40*$u) (40*$u) (176*$u) (10*$u)
            $g.FillPath($coluna, $c)
        }
    }

    # A bola, na frente e um pouco abaixo do centro.
    $cx = 128*$u; $cy = ($(if ($n -ge 24) { 150 } else { 128 }))*$u
    $r = ($(if ($n -ge 24) { 78 } else { 104 }))*$u
    $esp = [Math]::Max(1.0, 12*$u)
    $preto = [System.Drawing.Color]::FromArgb(255, 30, 24, 48)

    $sombra = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(70, 0, 0, 0))
    $g.FillEllipse($sombra, $cx - $r + 4*$u, $cy - $r + 8*$u, 2*$r, 2*$r)

    $topo = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        [System.Drawing.PointF]::new(0, $cy - $r), [System.Drawing.PointF]::new(0, $cy),
        [System.Drawing.Color]::FromArgb(255, 255, 104, 84), [System.Drawing.Color]::FromArgb(255, 222, 44, 52))
    $g.FillPie($topo, $cx - $r, $cy - $r, 2*$r, 2*$r, 180, 180)
    $branco = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 248, 246, 255))
    $g.FillPie($branco, $cx - $r, $cy - $r, 2*$r, 2*$r, 0, 180)

    $caneta = [System.Drawing.Pen]::new($preto, $esp)
    $g.DrawLine($caneta, $cx - $r, $cy, $cx + $r, $cy)
    $g.DrawEllipse($caneta, $cx - $r, $cy - $r, 2*$r, 2*$r)

    $rb = $r * 0.30
    $g.FillEllipse([System.Drawing.SolidBrush]::new($preto), $cx - $rb - $esp/2, $cy - $rb - $esp/2, 2*$rb + $esp, 2*$rb + $esp)
    $g.FillEllipse($branco, $cx - $rb + $esp/2, $cy - $rb + $esp/2, 2*$rb - $esp, 2*$rb - $esp)

    # Brilho no topo da bola.
    if ($n -ge 32) {
        $brilho = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(110, 255, 255, 255))
        $g.FillEllipse($brilho, $cx - $r*0.62, $cy - $r*0.78, $r*0.42, $r*0.26)
    }

    $g.Dispose()
    $bmp
}

function ConvertTo-Dib([System.Drawing.Bitmap]$bmp) {
    # BITMAPINFOHEADER + pixels BGRA de baixo para cima + máscara AND (zerada: o alfa já recorta).
    $n = $bmp.Width
    $ms = [IO.MemoryStream]::new()
    $w = [IO.BinaryWriter]::new($ms)
    $w.Write([uint32]40); $w.Write([int32]$n); $w.Write([int32]($n * 2))
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]0)
    $mascara = [int]([Math]::Ceiling($n / 32.0) * 4) * $n
    $w.Write([uint32]($n * $n * 4 + $mascara))
    $w.Write([int32]0); $w.Write([int32]0); $w.Write([uint32]0); $w.Write([uint32]0)
    for ($y = $n - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $n; $x++) {
            $c = $bmp.GetPixel($x, $y)
            $w.Write([byte]$c.B); $w.Write([byte]$c.G); $w.Write([byte]$c.R); $w.Write([byte]$c.A)
        }
    }
    $w.Write([byte[]]::new($mascara))
    $w.Flush()
    $ms
}

# Os pequenos em DIB clássico (o System.Drawing não lê PNG neles); 128 e 256 em PNG, bem menores.
$tamanhos = 16, 20, 24, 32, 40, 48, 64, 128, 256
$imagens = foreach ($n in $tamanhos) {
    $bmp = New-Icone $n
    if ($n -ge 128) {
        $ms = [IO.MemoryStream]::new()
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    } else {
        $ms = ConvertTo-Dib $bmp
    }
    if ($n -eq 256) { New-Item -ItemType Directory -Force (Split-Path $Previa) | Out-Null; $bmp.Save($Previa, [System.Drawing.Imaging.ImageFormat]::Png) }
    $bmp.Dispose()
    [pscustomobject]@{ Tamanho = $n; Dados = $ms.ToArray() }
}

# ICONDIR + ICONDIRENTRY[] + PNGs.
$fs = [IO.File]::Create((Resolve-Path -LiteralPath (Split-Path $Saida)).Path + '\' + (Split-Path $Saida -Leaf))
$w = [IO.BinaryWriter]::new($fs)
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$imagens.Count)
$offset = 6 + 16 * $imagens.Count
foreach ($img in $imagens) {
    $lado = if ($img.Tamanho -ge 256) { 0 } else { $img.Tamanho }
    $w.Write([byte]$lado); $w.Write([byte]$lado); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$img.Dados.Length); $w.Write([uint32]$offset)
    $offset += $img.Dados.Length
}
foreach ($img in $imagens) { $w.Write($img.Dados) }
$w.Dispose()
Write-Host "Ícone gravado em $Saida"

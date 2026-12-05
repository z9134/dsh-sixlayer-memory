# overlay.ps1 -- always-on-top subtitle bar for streaming speech recognition.
# Transparent by design: only the text is visible, with a soft shadow so it stays
# readable over any background. Polls a UTF-8 text file; exits when it disappears.
# Usage: powershell -STA -NoProfile -ExecutionPolicy Bypass -File overlay.ps1 -Path <file> -Title <text>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Title = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

function Brush([string]$hex) {
  return [System.Windows.Media.BrushConverter]::new().ConvertFromString($hex)
}

$w = New-Object System.Windows.Window
$w.WindowStyle = 'None'
$w.AllowsTransparency = $true
$w.Background = [System.Windows.Media.Brushes]::Transparent
$w.Topmost = $true
$w.ShowInTaskbar = $false
$w.ResizeMode = 'NoResize'
$w.Width = 1000
$w.Height = 132
$w.Left = ([System.Windows.SystemParameters]::PrimaryScreenWidth - 1000) / 2
$w.Top = [System.Windows.SystemParameters]::PrimaryScreenHeight - 240

# 只有文字，没有底板；靠阴影保证任何背景上都看得清
$stack = New-Object System.Windows.Controls.StackPanel
$stack.HorizontalAlignment = 'Center'
$stack.VerticalAlignment = 'Bottom'
$stack.Margin = [System.Windows.Thickness]::new(0, 0, 0, 6)

$tip = New-Object System.Windows.Controls.TextBlock
$tip.Text = $Title
$tip.FontSize = 12
$tip.Foreground = Brush '#B3FFFFFF'
$tip.HorizontalAlignment = 'Center'
$tip.Margin = [System.Windows.Thickness]::new(0, 0, 0, 2)
$tipShadow = New-Object System.Windows.Media.Effects.DropShadowEffect
$tipShadow.Color = [System.Windows.Media.Colors]::Black
$tipShadow.BlurRadius = 4
$tipShadow.ShadowDepth = 0
$tipShadow.Opacity = 0.95
$tip.Effect = $tipShadow

$tb = New-Object System.Windows.Controls.TextBlock
$tb.FontSize = 30
$tb.FontWeight = 'SemiBold'
$tb.TextWrapping = 'Wrap'
$tb.TextAlignment = 'Center'
$tb.Foreground = Brush '#FFFFFFFF'
$tb.Effect = $tipShadow.Clone()

$stack.Children.Add($tip) | Out-Null
$stack.Children.Add($tb) | Out-Null
$w.Content = $stack

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(120)
$timer.Add_Tick({
  if (-not (Test-Path -LiteralPath $Path)) { $timer.Stop(); $w.Close(); return }
  try {
    $t = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    if ($t -ne $tb.Text) { $tb.Text = $t }
  } catch { }
})
$timer.Start()
$w.ShowDialog() | Out-Null

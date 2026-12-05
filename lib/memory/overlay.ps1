# overlay.ps1 -- always-on-top subtitle bar for streaming speech recognition.
# Polls a UTF-8 text file and shows its content. Exit when the file disappears.
# Usage: powershell -STA -NoProfile -ExecutionPolicy Bypass -File overlay.ps1 -Path <file> -Title <text>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Title = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$w = New-Object System.Windows.Window
$w.WindowStyle = 'None'
$w.AllowsTransparency = $true
$w.Background = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#E6141A22')
$w.Topmost = $true
$w.ShowInTaskbar = $false
$w.ResizeMode = 'NoResize'
$w.Width = 940
$w.Height = 96
$screen = [System.Windows.SystemParameters]::PrimaryScreenWidth
$w.Left = ($screen - 940) / 2
$w.Top = [System.Windows.SystemParameters]::PrimaryScreenHeight - 220

$border = New-Object System.Windows.Controls.Border
$border.CornerRadius = [System.Windows.CornerRadius]::new(14)
$border.Padding = [System.Windows.Thickness]::new(20, 10, 20, 10)
$border.Background = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#F21B2330')

$stack = New-Object System.Windows.Controls.StackPanel
$tip = New-Object System.Windows.Controls.TextBlock
$tip.Text = $Title
$tip.FontSize = 12
$tip.Foreground = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#88FFFFFF')
$tip.Margin = [System.Windows.Thickness]::new(0, 0, 0, 4)
$tb = New-Object System.Windows.Controls.TextBlock
$tb.FontSize = 24
$tb.TextWrapping = 'Wrap'
$tb.Foreground = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#FFFFFFFF')
$stack.Children.Add($tip) | Out-Null
$stack.Children.Add($tb) | Out-Null
$border.Child = $stack
$w.Content = $border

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

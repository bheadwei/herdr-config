Add-Type -Namespace Win -Name Api -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr after, int x, int y, int w, int t, uint flags);
'@
$app = Get-Process herdr-app | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $app) { exit 1 }
$h = $app.MainWindowHandle
# None of this takes the keyboard: text being typed elsewhere must not land in an agent.
if ([Win.Api]::IsIconic($h)) { [void][Win.Api]::ShowWindow($h, 4) }   # SW_SHOWNOACTIVATE
$keep = 0x0001 -bor 0x0002 -bor 0x0010                                 # NOSIZE, NOMOVE, NOACTIVATE
[void][Win.Api]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, $keep)     # above everything
[void][Win.Api]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, $keep)     # but not pinned there

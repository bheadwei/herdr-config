Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Idle {
  [StructLayout(LayoutKind.Sequential)] struct Info { public uint Size; public uint Time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Info i);
  public static uint Ms() {
    Info i = new Info(); i.Size = (uint)Marshal.SizeOf(i);
    if (!GetLastInputInfo(ref i)) return uint.MaxValue;
    return unchecked((uint)Environment.TickCount - i.Time);
  }
}
'@
# Exit 0: no key or mouse for 2 seconds. Exit 2: still busy after 5 minutes.
$end = (Get-Date).AddMinutes(5)
while ((Get-Date) -lt $end) {
  if ([Idle]::Ms() -ge 2000) { exit 0 }
  Start-Sleep -Milliseconds 200
}
exit 2

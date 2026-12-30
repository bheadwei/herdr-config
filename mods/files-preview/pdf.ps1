# Draws one page of a PDF as a PNG with the PDF reader built into Windows, and prints how many pages there are.
param([string]$Pdf, [string]$Out, [uint32]$Page)
$ErrorActionPreference = 'Stop'
$MaxWidth = 1600
$MaxHeight = 2600

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]

function AsTask([string]$kind) {
  [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq $kind
  } | Select-Object -First 1
}
$operation = AsTask 'IAsyncOperation`1'
$action = AsTask 'IAsyncAction'
function Await($started, $type) {
  $task = $operation.MakeGenericMethod($type).Invoke($null, @($started))
  $null = $task.Wait(-1)
  $task.Result
}

try {
  # StorageFile only takes backslashes.
  $source = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync([IO.Path]::GetFullPath($Pdf))) ([Windows.Storage.StorageFile])
  $doc = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($source)) ([Windows.Data.Pdf.PdfDocument])
  $sheet = $doc.GetPage([uint32]($Page - 1))

  $target = [IO.Path]::GetFullPath($Out)
  [IO.File]::WriteAllBytes($target, (New-Object byte[] 0))
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($target)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])

  $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $size = $sheet.Size
  $options.DestinationWidth = [uint32][Math]::Max(1, [Math]::Floor([Math]::Min($MaxWidth, $MaxHeight * $size.Width / $size.Height)))
  $null = $action.Invoke($null, @($sheet.RenderToStreamAsync($stream, $options))).Wait(-1)
  try { $stream.Dispose() } catch { }
  $doc.PageCount
} catch {
  $why = $_.Exception
  while ($why.InnerException) { $why = $why.InnerException }
  # ERROR_WRONG_PASSWORD
  if ($why.HResult -eq -2147023573) { exit 4 }
  [Console]::Error.WriteLine("$($why.GetType().Name) $($why.HResult) $($why.Message)")
  exit 1
}

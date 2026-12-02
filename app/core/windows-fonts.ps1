[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName PresentationCore
$english = [Windows.Markup.XmlLanguage]::GetLanguage('en-us')
$chinese = [Windows.Markup.XmlLanguage]::GetLanguage('zh-cn')

function Get-FontRecord($font, $family) {
    $names = $font.FamilyNames
    $name = $names[$chinese]
    if (!$name) { $name = $family }
    $weights = foreach ($face in $font.GetTypefaces()) {
        if ($face.Style -eq [Windows.FontStyles]::Normal) { $face.Weight.ToOpenTypeWeight() }
    }
    @{ family = $family; name = $name; aliases = @($names.Values); weights = @($weights | Sort-Object -Unique) }
}

$fonts = @(
    foreach ($font in [Windows.Media.Fonts]::SystemFontFamilies) {
        Get-FontRecord $font $font.Source
    }
    $key = Get-Item 'HKCU:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts' -ErrorAction SilentlyContinue
    if ($key) {
        foreach ($entry in $key.GetValueNames()) {
            $file = $key.GetValue($entry)
            if ($file -isnot [string] -or $file -notmatch '\.(ttf|otf|ttc|otc)$') { continue }
            if (![IO.Path]::IsPathRooted($file)) { $file = Join-Path "$env:LOCALAPPDATA\Microsoft\Windows\Fonts" $file }
            if ($file -notmatch '^[a-z]:[\\/]' -or ![IO.File]::Exists($file)) { continue }
            try {
                $folder = [uri]([IO.Path]::GetDirectoryName($file) + '\')
                $leaf = [uri]::EscapeDataString([IO.Path]::GetFileName($file))
                foreach ($font in [Windows.Media.Fonts]::GetFontFamilies($folder, $leaf)) {
                    $family = $font.FamilyNames[$english]
                    if (!$family) { $family = $font.FamilyNames.Values | Select-Object -First 1 }
                    if (!$family) { continue }
                    $record = Get-FontRecord $font $family
                    $record.userFaces = @(foreach ($face in $font.GetTypefaces()) {
                        $glyph = $null
                        if ($face.TryGetGlyphTypeface([ref]$glyph) -and $glyph.StyleSimulations -eq 'None') {
                            @{ file = $file; weight = $glyph.Weight.ToOpenTypeWeight(); italic = $glyph.Style -ne [Windows.FontStyles]::Normal }
                        }
                    })
                    if ($record.userFaces.Count) {
                        $record.weights = @($record.userFaces.weight | Sort-Object -Unique)
                    }
                    $record
                }
            } catch { continue }
        }
    }
)
ConvertTo-Json -InputObject $fonts -Compress -Depth 3

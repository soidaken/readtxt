param(
  [string]$NshExe = "",
  [string]$OutDir = ".nsh\dist",
  [ValidateSet("msi", "nsis", "all")]
  [string]$Format = "msi"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Push-Location $RepoRoot

function Resolve-NshExecutable([string]$ExplicitPath) {
  if ($ExplicitPath) {
    if (-not (Test-Path $ExplicitPath)) {
      throw "Specified NshExe not found: $ExplicitPath"
    }
    return (Resolve-Path $ExplicitPath).Path
  }
  if ($env:NSH_EXE -and (Test-Path $env:NSH_EXE)) {
    return (Resolve-Path $env:NSH_EXE).Path
  }
  $cmd = Get-Command nsh -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue
  if ($cmd) {
    return $cmd
  }
  throw "nsh executable not found. Pass -NshExe <path>, set NSH_EXE, or add nsh to PATH."
}

function Copy-VcRuntimeDlls([string]$TargetDir) {
  $DllNames = @("vcruntime140.dll", "vcruntime140_1.dll")
  $RedistDirs = Get-ChildItem "C:\Program Files\Microsoft Visual Studio\*\*\VC\Redist\MSVC\*\x64\Microsoft.VC143.CRT" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -ExpandProperty FullName
  $SearchDirs = @($RedistDirs) + @("C:\Windows\System32")

  foreach ($dll in $DllNames) {
    $found = $null
    foreach ($dir in $SearchDirs) {
      if (-not $dir) { continue }
      $candidate = Join-Path $dir $dll
      if (Test-Path $candidate) {
        $found = $candidate
        break
      }
    }
    if (-not $found) {
      throw "Required VC++ runtime DLL not found: $dll"
    }
    Copy-Item -Path $found -Destination (Join-Path $TargetDir $dll) -Force
  }
}

try {
  $ResolvedNsh = Resolve-NshExecutable $NshExe

  # 1. Build trimmed release binary + portable directory/zip
  & $ResolvedNsh package --target windows -o $OutDir
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

  $Manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $RepoRoot "nsh.json") | ConvertFrom-Json
  $AppName = if ($Manifest.name) { [string]$Manifest.name } else { "readtxt" }
  $AppVersion = if ($Manifest.version) { [string]$Manifest.version } else { "0.1.0" }
  $AppId = if ($Manifest.id) { [string]$Manifest.id } else { "dev.readtxt.app" }

  $Extensions = @()
  foreach ($ft in $Manifest.fileTypes) {
    foreach ($ext in $ft.extensions) {
      if ($ext -and ($Extensions -notcontains $ext)) {
        $Extensions += [string]$ext
      }
    }
  }

  $DistPath = (Resolve-Path (Join-Path $RepoRoot $OutDir)).Path
  $AppDir = Join-Path $DistPath $AppName
  $ZipPath = Join-Path $DistPath "$AppName.zip"

  # 2. Bundle vcruntime140.dll + vcruntime140_1.dll and refresh portable zip
  Copy-VcRuntimeDlls $AppDir
  Compress-Archive -Path $AppDir -DestinationPath $ZipPath -Force

  $Outputs = [System.Collections.Generic.List[string]]::new()
  $Outputs.Add($ZipPath)

  # 3. Build WiX MSI installer (runs via Microsoft-signed msiexec.exe, avoiding %TEMP% unsigned extractor blocks)
  if ($Format -in @("msi", "all")) {
    $WxsPath = Join-Path $DistPath "$AppName.wxs"
    $MsiPath = Join-Path $DistPath "$AppName-setup.msi"
    $MsiVersion = if ($AppVersion -match '^\d+\.\d+\.\d+$') { "$AppVersion.0" } else { $AppVersion }

    $Wxs = [System.Collections.Generic.List[string]]::new()
    $Wxs.Add('<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">')
    $Wxs.Add("  <Package Name=`"$AppName`" Manufacturer=`"$AppName`" Version=`"$MsiVersion`" UpgradeCode=`"6F4A9E2B-7C1D-4E8A-9B3F-1D2E3F4A5B6C`" Scope=`"perUser`" Compressed=`"yes`" InstallerVersion=`"500`">")
    $Wxs.Add("    <MajorUpgrade DowngradeErrorMessage=`"A newer version of $AppName is already installed.`" />")
    $Wxs.Add('    <MediaTemplate EmbedCab="yes" CompressionLevel="high" />')
    $Wxs.Add("    <Icon Id=`"AppIcon.ico`" SourceFile=`"$AppName\nsh\icon.ico`" />")
    $Wxs.Add('    <Property Id="ARPPRODUCTICON" Value="AppIcon.ico" />')
    $Wxs.Add("")
    $Wxs.Add('    <StandardDirectory Id="LocalAppDataFolder">')
    $Wxs.Add('      <Directory Id="ProgramsFolder" Name="Programs">')
    $Wxs.Add("        <Directory Id=`"INSTALLFOLDER`" Name=`"$AppName`" />")
    $Wxs.Add('      </Directory>')
    $Wxs.Add('    </StandardDirectory>')
    $Wxs.Add("")
    $Wxs.Add('    <StandardDirectory Id="ProgramMenuFolder">')
    $Wxs.Add("      <Directory Id=`"AppProgramMenuDir`" Name=`"$AppName`">")
    $Wxs.Add('        <Component Id="ApplicationShortcut" Guid="7A1B2C3D-4E5F-6789-ABCD-EF0123456789">')
    $Wxs.Add("          <Shortcut Id=`"StartMenuShortcut`" Name=`"$AppName`" Target=`"[INSTALLFOLDER]$AppName.exe`" WorkingDirectory=`"INSTALLFOLDER`" Icon=`"AppIcon.ico`" />")
    $Wxs.Add('          <RemoveFolder Id="RemoveProgramMenuDir" On="uninstall" />')
    $Wxs.Add("          <RegistryValue Root=`"HKCU`" Key=`"Software\$AppName`" Name=`"Installed`" Type=`"integer`" Value=`"1`" KeyPath=`"yes`" />")
    $Wxs.Add('        </Component>')
    $Wxs.Add('      </Directory>')
    $Wxs.Add('    </StandardDirectory>')
    $Wxs.Add("")
    $Wxs.Add('    <ComponentGroup Id="AppFiles" Directory="INSTALLFOLDER">')
    $Wxs.Add("      <Files Include=`"$AppName\**`" />")
    $Wxs.Add('    </ComponentGroup>')
    $Wxs.Add("")
    $Wxs.Add('    <Component Id="ShellIntegration" Directory="INSTALLFOLDER" Guid="8B2C3D4E-5F6A-7890-BCDE-F01234567890">')
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\$AppName`" Name=`"InstallDir`" Type=`"string`" Value=`"[INSTALLFOLDER]`" KeyPath=`"yes`" />")
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\Classes\*\shell\OpenWithReadtxt" Value="用 readtxt 打开" Type="string" />')
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\*\shell\OpenWithReadtxt`" Name=`"Icon`" Value=`"[INSTALLFOLDER]$AppName.exe,0`" Type=`"string`" />")
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\*\shell\OpenWithReadtxt\command`" Value=`"&quot;[INSTALLFOLDER]$AppName.exe&quot; &quot;%1&quot;`" Type=`"string`" />")
    $Wxs.Add("")
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\Classes\readtxt.Document" Value="readtxt Text Document" Type="string" />')
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\readtxt.Document\DefaultIcon`" Value=`"[INSTALLFOLDER]$AppName.exe,0`" Type=`"string`" />")
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\readtxt.Document\shell\open\command`" Value=`"&quot;[INSTALLFOLDER]$AppName.exe&quot; &quot;%1&quot;`" Type=`"string`" />")
    $Wxs.Add("")
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\Classes\Applications\readtxt.exe" Name="FriendlyAppName" Value="readtxt" Type="string" />')
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\Applications\readtxt.exe\DefaultIcon`" Value=`"[INSTALLFOLDER]$AppName.exe,0`" Type=`"string`" />")
    $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\Applications\readtxt.exe\shell\open\command`" Value=`"&quot;[INSTALLFOLDER]$AppName.exe&quot; &quot;%1&quot;`" Type=`"string`" />")
    $Wxs.Add("")
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\readtxt\Capabilities" Name="ApplicationName" Value="readtxt" Type="string" />')
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\readtxt\Capabilities" Name="ApplicationDescription" Value="极简高速现代轻量文本与代码查看编辑器" Type="string" />')
    $Wxs.Add('      <RegistryValue Root="HKCU" Key="Software\RegisteredApplications" Name="readtxt" Value="Software\readtxt\Capabilities" Type="string" />')
    foreach ($ext in $Extensions) {
      $dotExt = ".$ext"
      $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\Applications\readtxt.exe\SupportedTypes`" Name=`"$dotExt`" Value=`"`" Type=`"string`" />")
      $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\readtxt\Capabilities\FileAssociations`" Name=`"$dotExt`" Value=`"readtxt.Document`" Type=`"string`" />")
      $Wxs.Add("      <RegistryValue Root=`"HKCU`" Key=`"Software\Classes\$dotExt\OpenWithProgids`" Name=`"readtxt.Document`" Value=`"`" Type=`"string`" />")
    }
    $Wxs.Add('    </Component>')
    $Wxs.Add("")
    $Wxs.Add('    <Feature Id="MainFeature" Title="readtxt" Level="1">')
    $Wxs.Add('      <ComponentGroupRef Id="AppFiles" />')
    $Wxs.Add('      <ComponentRef Id="ApplicationShortcut" />')
    $Wxs.Add('      <ComponentRef Id="ShellIntegration" />')
    $Wxs.Add('    </Feature>')
    $Wxs.Add('  </Package>')
    $Wxs.Add('</Wix>')

    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($WxsPath, ($Wxs -join "`r`n"), $Utf8NoBom)

    $WixCandidates = @(
      (Get-Command wix.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
      (Join-Path $env:USERPROFILE ".dotnet\tools\wix.exe")
    ) | Where-Object { $_ -and (Test-Path $_) }

    $WixExe = $WixCandidates | Select-Object -First 1
    if (-not $WixExe) {
      throw "wix.exe (WiX Toolset) not found. Install with: dotnet tool install --global wix"
    }

    Push-Location $DistPath
    try {
      & $WixExe build $WxsPath -arch x64 -o $MsiPath
      if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
      }
    }
    finally {
      Pop-Location
    }
    $Outputs.Add($MsiPath)
  }

  # 4. Optional NSIS EXE installer
  if ($Format -in @("nsis", "all")) {
    $NsiPath = Join-Path $DistPath "$AppName.nsi"
    $SetupExe = Join-Path $DistPath "$AppName-setup.exe"

    $Lines = [System.Collections.Generic.List[string]]::new()
    $Lines.Add("; Made by scripts/package-installer.ps1; compile with NSIS 3 (makensis.exe).")
    $Lines.Add("Unicode True")
    $Lines.Add('!include "MUI2.nsh"')
    $Lines.Add('!include "x64.nsh"')
    $Lines.Add("")
    $Lines.Add("Name `"$AppName $AppVersion`"")
    $Lines.Add('OutFile "readtxt-setup.exe"')
    $Lines.Add("InstallDir `"`$LOCALAPPDATA\Programs\$AppName`"")
    $Lines.Add("InstallDirRegKey HKCU `"Software\$AppName`" `"InstallDir`"")
    $Lines.Add("RequestExecutionLevel user")
    $Lines.Add("SetCompressor /SOLID lzma")
    $Lines.Add("BrandingText `"$AppName $AppVersion`"")
    $Lines.Add("")
    $Lines.Add('!define MUI_ICON "readtxt\nsh\icon.ico"')
    $Lines.Add('!define MUI_UNICON "readtxt\nsh\icon.ico"')
    $Lines.Add('!define MUI_ABORTWARNING')
    $Lines.Add('!define MUI_COMPONENTSPAGE_SMALLDESC')
    $Lines.Add('!define MUI_FINISHPAGE_RUN "$INSTDIR\readtxt.exe"')
    $Lines.Add("")
    $Lines.Add('!insertmacro MUI_PAGE_WELCOME')
    $Lines.Add('!insertmacro MUI_PAGE_DIRECTORY')
    $Lines.Add('!insertmacro MUI_PAGE_COMPONENTS')
    $Lines.Add('!insertmacro MUI_PAGE_INSTFILES')
    $Lines.Add('!insertmacro MUI_PAGE_FINISH')
    $Lines.Add("")
    $Lines.Add('!insertmacro MUI_UNPAGE_CONFIRM')
    $Lines.Add('!insertmacro MUI_UNPAGE_INSTFILES')
    $Lines.Add("")
    $Lines.Add('!insertmacro MUI_LANGUAGE "SimpChinese"')
    $Lines.Add('!insertmacro MUI_LANGUAGE "English"')
    $Lines.Add("")
    $Lines.Add('Function .onInit')
    $Lines.Add('  ${IfNot} ${RunningX64}')
    $Lines.Add('    MessageBox MB_OK|MB_ICONSTOP "readtxt 仅支持 64 位 Windows 系统。"')
    $Lines.Add('    Abort')
    $Lines.Add('  ${EndIf}')
    $Lines.Add('  SetRegView 64')
    $Lines.Add('FunctionEnd')
    $Lines.Add("")
    $Lines.Add('Function un.onInit')
    $Lines.Add('  SetRegView 64')
    $Lines.Add('FunctionEnd')
    $Lines.Add("")
    $Lines.Add('Section "readtxt 主程序 (必需)" SecMain')
    $Lines.Add('  SectionIn RO')
    $Lines.Add('  SetOutPath "$INSTDIR"')
    $Lines.Add('  RMDir /r "$INSTDIR\nsh"')
    $Lines.Add('  File /r "readtxt\*.*"')
    $Lines.Add('  WriteUninstaller "$INSTDIR\uninstall.exe"')
    $Lines.Add("")
    $Lines.Add("  WriteRegStr HKCU `"Software\$AppName`" `"InstallDir`" `"`$INSTDIR`"")
    $Lines.Add("  WriteRegStr HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"DisplayName`" `"$AppName`"")
    $Lines.Add("  WriteRegStr HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"DisplayVersion`" `"$AppVersion`"")
    $Lines.Add("  WriteRegStr HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"Publisher`" `"$AppName`"")
    $Lines.Add("  WriteRegStr HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"DisplayIcon`" `"`$INSTDIR\readtxt.exe`"")
    $Lines.Add("  WriteRegStr HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"InstallLocation`" `"`$INSTDIR`"")
    $Lines.Add('  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $AppId + '" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""')
    $Lines.Add('  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $AppId + '" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"')
    $Lines.Add("  WriteRegDWORD HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"NoModify`" 1")
    $Lines.Add("  WriteRegDWORD HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`" `"NoRepair`" 1")
    $Lines.Add("")
    $Lines.Add('  CreateDirectory "$SMPROGRAMS\readtxt"')
    $Lines.Add('  CreateShortCut "$SMPROGRAMS\readtxt\readtxt.lnk" "$INSTDIR\readtxt.exe"')
    $Lines.Add('  CreateShortCut "$SMPROGRAMS\readtxt\卸载 readtxt.lnk" "$INSTDIR\uninstall.exe"')
    $Lines.Add('SectionEnd')
    $Lines.Add("")
    $Lines.Add("Section `"关联常见文本与代码文件 ($($Extensions.Count) 种格式)`" SecFileAssoc")
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\readtxt.Document" "" "readtxt Text Document"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\readtxt.Document\DefaultIcon" "" "$INSTDIR\readtxt.exe,0"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\readtxt.Document\shell\open\command" "" "$\"$INSTDIR\readtxt.exe$\" $\"%1$\""')
    $Lines.Add("")
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\Applications\readtxt.exe" "FriendlyAppName" "readtxt"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\Applications\readtxt.exe\DefaultIcon" "" "$INSTDIR\readtxt.exe,0"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\Applications\readtxt.exe\shell\open\command" "" "$\"$INSTDIR\readtxt.exe$\" $\"%1$\""')
    $Lines.Add("")
    $Lines.Add('  WriteRegStr HKCU "Software\readtxt\Capabilities" "ApplicationName" "readtxt"')
    $Lines.Add('  WriteRegStr HKCU "Software\readtxt\Capabilities" "ApplicationDescription" "极简高速现代轻量文本与代码查看编辑器"')
    $Lines.Add('  WriteRegStr HKCU "Software\RegisteredApplications" "readtxt" "Software\readtxt\Capabilities"')
    foreach ($ext in $Extensions) {
      $dotExt = ".$ext"
      $Lines.Add("  WriteRegStr HKCU `"Software\Classes\Applications\readtxt.exe\SupportedTypes`" `"$dotExt`" `"`"")
      $Lines.Add("  WriteRegStr HKCU `"Software\readtxt\Capabilities\FileAssociations`" `"$dotExt`" `"readtxt.Document`"")
      $Lines.Add("  WriteRegStr HKCU `"Software\Classes\$dotExt\OpenWithProgids`" `"readtxt.Document`" `"`"")
    }
    $Lines.Add('  System::Call ''shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)''')
    $Lines.Add('SectionEnd')
    $Lines.Add("")
    $Lines.Add('Section "添加资源管理器右键菜单「用 readtxt 打开」" SecContextMenu')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\*\shell\OpenWithReadtxt" "" "用 readtxt 打开"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\*\shell\OpenWithReadtxt" "Icon" "$INSTDIR\readtxt.exe,0"')
    $Lines.Add('  WriteRegStr HKCU "Software\Classes\*\shell\OpenWithReadtxt\command" "" "$\"$INSTDIR\readtxt.exe$\" $\"%1$\""')
    $Lines.Add('SectionEnd')
    $Lines.Add("")
    $Lines.Add('Section /o "创建桌面快捷方式" SecDesktop')
    $Lines.Add('  CreateShortCut "$DESKTOP\readtxt.lnk" "$INSTDIR\readtxt.exe"')
    $Lines.Add('SectionEnd')
    $Lines.Add("")
    $Lines.Add('LangString DESC_SecMain ${LANG_SIMPCHINESE} "安装 readtxt 主程序与核心运行文件。"')
    $Lines.Add('LangString DESC_SecFileAssoc ${LANG_SIMPCHINESE} "将 .txt、.md、.json、.xml、.log、.yaml、.csv 等常见格式注册为可用 readtxt 打开。"')
    $Lines.Add('LangString DESC_SecContextMenu ${LANG_SIMPCHINESE} "在文件右键菜单中添加「用 readtxt 打开」。"')
    $Lines.Add('LangString DESC_SecDesktop ${LANG_SIMPCHINESE} "在桌面创建 readtxt 快捷方式。"')
    $Lines.Add('LangString DESC_SecMain ${LANG_ENGLISH} "Install readtxt core application and runtime files."')
    $Lines.Add('LangString DESC_SecFileAssoc ${LANG_ENGLISH} "Register common text and code file extensions to open with readtxt."')
    $Lines.Add('LangString DESC_SecContextMenu ${LANG_ENGLISH} "Add Open with readtxt to the Explorer context menu."')
    $Lines.Add('LangString DESC_SecDesktop ${LANG_ENGLISH} "Create a desktop shortcut for readtxt."')
    $Lines.Add('!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN')
    $Lines.Add('  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} $(DESC_SecMain)')
    $Lines.Add('  !insertmacro MUI_DESCRIPTION_TEXT ${SecFileAssoc} $(DESC_SecFileAssoc)')
    $Lines.Add('  !insertmacro MUI_DESCRIPTION_TEXT ${SecContextMenu} $(DESC_SecContextMenu)')
    $Lines.Add('  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} $(DESC_SecDesktop)')
    $Lines.Add('!insertmacro MUI_FUNCTION_DESCRIPTION_END')
    $Lines.Add("")
    $Lines.Add('Section "Uninstall"')
    $Lines.Add('  RMDir /r "$INSTDIR\nsh"')
    $Lines.Add('  Delete "$INSTDIR\readtxt.exe"')
    $Lines.Add('  Delete "$INSTDIR\vcruntime140.dll"')
    $Lines.Add('  Delete "$INSTDIR\vcruntime140_1.dll"')
    $Lines.Add('  Delete "$INSTDIR\uninstall.exe"')
    $Lines.Add('  RMDir "$INSTDIR"')
    $Lines.Add("")
    $Lines.Add('  Delete "$DESKTOP\readtxt.lnk"')
    $Lines.Add('  RMDir /r "$SMPROGRAMS\readtxt"')
    $Lines.Add("")
    $Lines.Add('  DeleteRegKey HKCU "Software\Classes\*\shell\OpenWithReadtxt"')
    $Lines.Add('  DeleteRegKey HKCU "Software\Classes\readtxt.Document"')
    $Lines.Add('  DeleteRegKey HKCU "Software\Classes\Applications\readtxt.exe"')
    $Lines.Add('  DeleteRegKey HKCU "Software\readtxt"')
    $Lines.Add('  DeleteRegValue HKCU "Software\RegisteredApplications" "readtxt"')
    foreach ($ext in $Extensions) {
      $dotExt = ".$ext"
      $Lines.Add("  DeleteRegValue HKCU `"Software\Classes\$dotExt\OpenWithProgids`" `"readtxt.Document`"")
    }
    $Lines.Add("  DeleteRegKey HKCU `"Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId`"")
    $Lines.Add("  DeleteRegValue HKCU `"Software\Microsoft\Windows\CurrentVersion\Run`" `"$AppId`"")
    $Lines.Add('  System::Call ''shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)''')
    $Lines.Add('SectionEnd')

    $Utf8Bom = New-Object System.Text.UTF8Encoding($true)
    [System.IO.File]::WriteAllText($NsiPath, ($Lines -join "`r`n"), $Utf8Bom)

    $MakensisCandidates = @(
      (Get-Command makensis.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
      "C:\Program Files (x86)\NSIS\makensis.exe",
      "C:\Program Files\NSIS\makensis.exe",
      (Join-Path $env:LOCALAPPDATA "Programs\NSIS\makensis.exe")
    ) | Where-Object { $_ -and (Test-Path $_) }

    $Makensis = $MakensisCandidates | Select-Object -First 1
    if (-not $Makensis) {
      throw "makensis.exe (NSIS) not found."
    }

    & $Makensis /V2 $NsiPath
    if ($LASTEXITCODE -ne 0) {
      exit $LASTEXITCODE
    }
    $Outputs.Add($SetupExe)
  }

  Get-Item $Outputs | Format-List FullName, Length, LastWriteTime
}
finally {
  Pop-Location
}

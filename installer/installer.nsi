; Kirari 扩展包 · 中文语音合成（AISHELL3）
;
; 这是一个**独立安装包**：它只往数据根里放一个扩展包目录，不碰桌宠本体。
; 目标是让「装扩展」和「装桌宠」完全解耦：卸载扩展不会影响桌宠，反之亦然。
;
; 默认安装位置：%USERPROFILE%\.kirari\extensions\com.akisaki.voice.aishell3
;   （与 electron/kirari-home.ts 的 LAYOUT.extensions 一致）
; 允许 /D=自定义目录覆盖（测试与高级用户用）。

Unicode true

!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.2.0"
!endif

!define PACK_ID "com.akisaki.voice.aishell3"
!define PRODUCT_NAME "Kirari 扩展 · 中文语音（AISHELL3）"
!define PUBLISHER "Aki"
; 本脚本在 installer/ 下，ROOT 指向扩展包根目录
!define ROOT "${__FILEDIR__}\.."

Name "${PRODUCT_NAME}"
OutFile "${ROOT}\release\kirari-voice-pack-aishell3-setup-${APP_VERSION}.exe"
InstallDir "$PROFILE\.kirari\extensions\${PACK_ID}"
!ifndef ISOLATED_TEST
InstallDirRegKey HKCU "Software\Kirari\Extensions\${PACK_ID}" "InstallLocation"
!endif
RequestExecutionLevel user
SetCompressor /SOLID lzma

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT_NAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "Kirari 语音扩展包安装程序"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Aki"

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 Kirari 中文语音扩展"
!define MUI_WELCOMEPAGE_TEXT "这个扩展包会让绮莉开口说话。$\r$\n$\r$\n音色库需另装（AISHELL3 提供 174 个音色），默认在本机运行。选择在线模式后，会把待识别的音频或待合成的文本发送给指定服务。$\r$\n$\r$\n安装位置：$\r$\n  %USERPROFILE%\.kirari\extensions\${PACK_ID}$\r$\n$\r$\n重启绮莉后请在语音设置下载音色库。"
!define MUI_FINISHPAGE_TITLE "装好了"
!define MUI_FINISHPAGE_TEXT "重启绮莉后，语音扩展会自动加载。$\r$\n$\r$\n要彻底移除，可在「设置 → 应用」里卸载本扩展，或运行安装目录下的 uninstall.exe。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "扩展包文件" SecMain
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\manifest.json" staging
  IfFileExists "$INSTDIR\bin" blocked
  IfFileExists "$INSTDIR\lib" blocked
  IfFileExists "$INSTDIR\node_modules" blocked
staging:
  IfFileExists "$INSTDIR\.kirari-stage" blocked
  IfFileExists "$INSTDIR\.kirari-old" blocked
  ClearErrors
  SetOutPath "$INSTDIR\.kirari-stage"

  ; 只装运行必需的东西；scripts/（自测与构建脚本）不随包发布
  File "${ROOT}\manifest.json"
  File "${ROOT}\package.json"
  File "${ROOT}\voices.catalog.json"
  SetOutPath "$INSTDIR\.kirari-stage\bin"
  File /r "${ROOT}\bin\*.*"
  SetOutPath "$INSTDIR\.kirari-stage\lib"
  File /r "${ROOT}\lib\*.*"
  SetOutPath "$INSTDIR\.kirari-stage\node_modules"
  File /r "${ROOT}\node_modules\*.*"

  SetOutPath "$INSTDIR\.kirari-stage"
  WriteUninstaller "$INSTDIR\.kirari-stage\uninstall.exe"
  SetOutPath "$INSTDIR"
  IfErrors failed
  CreateDirectory "$INSTDIR\.kirari-old"
  IfErrors failed
  IfFileExists "$INSTDIR\bin" 0 +3
  Rename "$INSTDIR\bin" "$INSTDIR\.kirari-old\bin"
  IfErrors restore
  IfFileExists "$INSTDIR\lib" 0 +3
  Rename "$INSTDIR\lib" "$INSTDIR\.kirari-old\lib"
  IfErrors restore
  IfFileExists "$INSTDIR\node_modules" 0 +3
  Rename "$INSTDIR\node_modules" "$INSTDIR\.kirari-old\node_modules"
  IfErrors restore
  IfFileExists "$INSTDIR\package.json" 0 +3
  Rename "$INSTDIR\package.json" "$INSTDIR\.kirari-old\package.json"
  IfErrors restore
  IfFileExists "$INSTDIR\voices.catalog.json" 0 +3
  Rename "$INSTDIR\voices.catalog.json" "$INSTDIR\.kirari-old\voices.catalog.json"
  IfErrors restore
  IfFileExists "$INSTDIR\uninstall.exe" 0 +3
  Rename "$INSTDIR\uninstall.exe" "$INSTDIR\.kirari-old\uninstall.exe"
  IfErrors restore
  IfFileExists "$INSTDIR\manifest.json" 0 +3
  Rename "$INSTDIR\manifest.json" "$INSTDIR\.kirari-old\manifest.json"
  IfErrors restore
  Rename "$INSTDIR\.kirari-stage\bin" "$INSTDIR\bin"
  IfErrors undo0
  Rename "$INSTDIR\.kirari-stage\lib" "$INSTDIR\lib"
  IfErrors undo1
  Rename "$INSTDIR\.kirari-stage\node_modules" "$INSTDIR\node_modules"
  IfErrors undo2
  Rename "$INSTDIR\.kirari-stage\package.json" "$INSTDIR\package.json"
  IfErrors undo3
  Rename "$INSTDIR\.kirari-stage\voices.catalog.json" "$INSTDIR\voices.catalog.json"
  IfErrors undo4
  Rename "$INSTDIR\.kirari-stage\uninstall.exe" "$INSTDIR\uninstall.exe"
  IfErrors undo5
  Rename "$INSTDIR\.kirari-stage\manifest.json" "$INSTDIR\manifest.json"
  IfErrors undo6
  RMDir /r "$INSTDIR\.kirari-old"
  RMDir "$INSTDIR\.kirari-stage"
  Goto installed
undo6:
  Rename "$INSTDIR\uninstall.exe" "$INSTDIR\.kirari-stage\uninstall.exe"
undo5:
  Rename "$INSTDIR\voices.catalog.json" "$INSTDIR\.kirari-stage\voices.catalog.json"
undo4:
  Rename "$INSTDIR\package.json" "$INSTDIR\.kirari-stage\package.json"
undo3:
  Rename "$INSTDIR\node_modules" "$INSTDIR\.kirari-stage\node_modules"
undo2:
  Rename "$INSTDIR\lib" "$INSTDIR\.kirari-stage\lib"
undo1:
  Rename "$INSTDIR\bin" "$INSTDIR\.kirari-stage\bin"
undo0:
restore:
  IfFileExists "$INSTDIR\.kirari-old\bin" 0 +2
  Rename "$INSTDIR\.kirari-old\bin" "$INSTDIR\bin"
  IfFileExists "$INSTDIR\.kirari-old\lib" 0 +2
  Rename "$INSTDIR\.kirari-old\lib" "$INSTDIR\lib"
  IfFileExists "$INSTDIR\.kirari-old\node_modules" 0 +2
  Rename "$INSTDIR\.kirari-old\node_modules" "$INSTDIR\node_modules"
  IfFileExists "$INSTDIR\.kirari-old\package.json" 0 +2
  Rename "$INSTDIR\.kirari-old\package.json" "$INSTDIR\package.json"
  IfFileExists "$INSTDIR\.kirari-old\voices.catalog.json" 0 +2
  Rename "$INSTDIR\.kirari-old\voices.catalog.json" "$INSTDIR\voices.catalog.json"
  IfFileExists "$INSTDIR\.kirari-old\uninstall.exe" 0 +2
  Rename "$INSTDIR\.kirari-old\uninstall.exe" "$INSTDIR\uninstall.exe"
  IfFileExists "$INSTDIR\.kirari-old\manifest.json" 0 +2
  Rename "$INSTDIR\.kirari-old\manifest.json" "$INSTDIR\manifest.json"
  RMDir "$INSTDIR\.kirari-old"
failed:
  RMDir /r "$INSTDIR\.kirari-stage"
blocked:
  SetErrorLevel 1
  Abort "升级未完成，请关闭扩展并检查安装目录中的备份。"
installed:
!ifndef ISOLATED_TEST
  WriteRegStr HKCU "Software\Kirari\Extensions\${PACK_ID}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Kirari\Extensions\${PACK_ID}" "Version" "${APP_VERSION}"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3" "NoRepair" 1
!endif
SectionEnd

Section "Uninstall"
  ; 保留用户安装的音色库
  RMDir /r "$INSTDIR\bin"
  RMDir /r "$INSTDIR\lib"
  Delete "$INSTDIR\voices.catalog.json"
  RMDir /r "$INSTDIR\node_modules"
  Delete "$INSTDIR\manifest.json"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\package-lock.json"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"

!ifndef ISOLATED_TEST
  DeleteRegKey HKCU "Software\Kirari\Extensions\${PACK_ID}"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KirariExtAishell3"
!endif
SectionEnd

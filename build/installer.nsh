; ==============================================================================
; LumiRead Custom NSIS MUI2 Installer Script
; Aesthetic: Material 3 Expressive · Saga
; ==============================================================================

!include "FileFunc.nsh"

; Seamless M3E paper surface matching installerSidebar & installerHeader
!define LUMIREAD_CODENAME "Saga"
!define LUMIREAD_INSTALL_OPTIONS "Software\LumiRead\InstallOptions"
!define MUI_BGCOLOR "FDFBF7"
!define MUI_TEXTCOLOR "1C1917"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_HEADERIMAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_ABORTWARNING

!macro customHeader
  BrandingText "LumiRead ${VERSION} · ${LUMIREAD_CODENAME}"
!macroend

!ifndef BUILD_UNINSTALLER
  Var optDesktopShortcut
  Var optStartMenuShortcut
  Var optContextMenu
  Var hwndDesktopCb
  Var hwndStartMenuCb
  Var hwndContextMenuCb
!endif

!macro lumiReadInstallOption OPTION VALUE
  ReadRegStr ${VALUE} HKCU "${LUMIREAD_INSTALL_OPTIONS}" "${OPTION}"
  ${If} ${VALUE} != "0"
    StrCpy ${VALUE} "1"
  ${EndIf}
  ClearErrors
!macroend

!macro customInit
  !insertmacro lumiReadInstallOption "DesktopShortcut" $optDesktopShortcut
  !insertmacro lumiReadInstallOption "StartMenuShortcut" $optStartMenuShortcut
  !insertmacro lumiReadInstallOption "ContextMenu" $optContextMenu
!macroend

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "欢迎安装 LumiRead"
  !define MUI_WELCOMEPAGE_TEXT "LumiRead ${VERSION}（${LUMIREAD_CODENAME}）是一款轻量、离线优先的现代桌面阅读器，融合 Material 3 Expressive 视觉层级与双引擎排版渲染。$\r$\n$\r$\n原生支持 Markdown、EPUB、TXT 与 HTML/MHTML 文档，内置 Vault 本地工作区、划词批注、语音朗读与 PDF 导出。$\r$\n$\r$\n点击「下一步」设置安装目录与系统集成选项。"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  Page custom LumiOptionsPageCreate LumiOptionsPageLeave

  Function LumiOptionsPageCreate
    ${if} ${isUpdated}
      Abort
    ${endif}

    !insertmacro MUI_HEADER_TEXT "自定义安装选项" "选择桌面快捷方式与系统右键菜单集成，卸载时将自动清理。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0u 4u 290u 14u "请按需勾选以下桌面集成项（默认全部开启）："
    Pop $0

    ${NSD_CreateCheckBox} 4u 24u 286u 12u "创建桌面快捷方式（LumiRead）"
    Pop $hwndDesktopCb
    ${If} $optDesktopShortcut == "1"
      ${NSD_SetState} $hwndDesktopCb ${BST_CHECKED}
    ${Else}
      ${NSD_SetState} $hwndDesktopCb ${BST_UNCHECKED}
    ${EndIf}

    ${NSD_CreateCheckBox} 4u 42u 286u 12u "创建「开始」菜单快捷方式"
    Pop $hwndStartMenuCb
    ${If} $optStartMenuShortcut == "1"
      ${NSD_SetState} $hwndStartMenuCb ${BST_CHECKED}
    ${Else}
      ${NSD_SetState} $hwndStartMenuCb ${BST_UNCHECKED}
    ${EndIf}

    ${NSD_CreateCheckBox} 4u 60u 286u 12u "添加资源管理器右键「使用 LumiRead 阅读」菜单"
    Pop $hwndContextMenuCb
    ${If} $optContextMenu == "1"
      ${NSD_SetState} $hwndContextMenuCb ${BST_CHECKED}
    ${Else}
      ${NSD_SetState} $hwndContextMenuCb ${BST_UNCHECKED}
    ${EndIf}

    ${NSD_CreateLabel} 16u 75u 274u 12u "覆盖 .md / .markdown / .epub / .txt / .html / .htm / .mhtml 文件类型"
    Pop $0

    ${NSD_CreateLabel} 4u 98u 286u 24u "提示：您的本地书库、阅读进度、高亮与批注保存在用户目录，卸载程序时默认完整保留。"
    Pop $0

    nsDialogs::Show
  FunctionEnd

  Function LumiOptionsPageLeave
    ${NSD_GetState} $hwndDesktopCb $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $optDesktopShortcut "1"
    ${Else}
      StrCpy $optDesktopShortcut "0"
    ${EndIf}

    ${NSD_GetState} $hwndStartMenuCb $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $optStartMenuShortcut "1"
    ${Else}
      StrCpy $optStartMenuShortcut "0"
    ${EndIf}

    ${NSD_GetState} $hwndContextMenuCb $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $optContextMenu "1"
    ${Else}
      StrCpy $optContextMenu "0"
    ${EndIf}
  FunctionEnd
!macroend

!macro customFinishPage
  Function LumiStartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_TITLE "LumiRead 已准备就绪"
  !define MUI_FINISHPAGE_TEXT "LumiRead ${VERSION} 已成功安装到您的计算机。$\r$\n$\r$\n点击「完成」关闭安装向导，即刻开启静谧专注的离线阅读体验。"
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "立即启动 LumiRead"
  !define MUI_FINISHPAGE_RUN_FUNCTION "LumiStartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "卸载 LumiRead"
  !define MUI_WELCOMEPAGE_TEXT "此向导将从您的计算机移除 LumiRead 程序文件、快捷方式及资源管理器右键菜单。$\r$\n$\r$\n您的本地书库、阅读进度、高亮与批注数据将被安全保留。"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro lumiRegisterContextMenu EXT
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\LumiRead" "" "使用 LumiRead 阅读"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\LumiRead" "Icon" "$INSTDIR\LumiRead.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\LumiRead\command" "" '"$INSTDIR\LumiRead.exe" "%1"'
!macroend

!macro lumiUnregisterContextMenu EXT
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\LumiRead"
!macroend

!macro customInstall
  ${If} $optDesktopShortcut == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${EndIf}

  ${If} $optStartMenuShortcut == "0"
    WinShell::UninstShortcut "$newStartMenuLink"
    Delete "$newStartMenuLink"
    !ifdef MENU_FILENAME
      RMDir "$SMPROGRAMS\${MENU_FILENAME}"
    !endif
    StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${EndIf}

  ${If} $optContextMenu == "1"
    DetailPrint "正在配置 LumiRead 系统文件右键菜单与关联..."
    !insertmacro lumiRegisterContextMenu ".md"
    !insertmacro lumiRegisterContextMenu ".markdown"
    !insertmacro lumiRegisterContextMenu ".epub"
    !insertmacro lumiRegisterContextMenu ".txt"
    !insertmacro lumiRegisterContextMenu ".html"
    !insertmacro lumiRegisterContextMenu ".htm"
    !insertmacro lumiRegisterContextMenu ".mhtml"
  ${Else}
    DetailPrint "已跳过右键菜单集成，清理既有右键菜单项..."
    !insertmacro lumiUnregisterContextMenu ".md"
    !insertmacro lumiUnregisterContextMenu ".markdown"
    !insertmacro lumiUnregisterContextMenu ".epub"
    !insertmacro lumiUnregisterContextMenu ".txt"
    !insertmacro lumiUnregisterContextMenu ".html"
    !insertmacro lumiUnregisterContextMenu ".htm"
    !insertmacro lumiUnregisterContextMenu ".mhtml"
  ${EndIf}

  System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  ${IfNot} ${Silent}
    WriteRegStr HKCU "${LUMIREAD_INSTALL_OPTIONS}" "DesktopShortcut" "$optDesktopShortcut"
    WriteRegStr HKCU "${LUMIREAD_INSTALL_OPTIONS}" "StartMenuShortcut" "$optStartMenuShortcut"
    WriteRegStr HKCU "${LUMIREAD_INSTALL_OPTIONS}" "ContextMenu" "$optContextMenu"
  ${EndIf}
!macroend

!macro customUnInstall
  DetailPrint "正在清理 LumiRead 快捷菜单与注册表配置..."

  !insertmacro lumiUnregisterContextMenu ".md"
  !insertmacro lumiUnregisterContextMenu ".markdown"
  !insertmacro lumiUnregisterContextMenu ".epub"
  !insertmacro lumiUnregisterContextMenu ".txt"
  !insertmacro lumiUnregisterContextMenu ".html"
  !insertmacro lumiUnregisterContextMenu ".htm"
  !insertmacro lumiUnregisterContextMenu ".mhtml"

  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "${LUMIREAD_INSTALL_OPTIONS}"
  ${EndIf}

  System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

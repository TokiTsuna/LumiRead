; ==============================================================================
; LumiRead Custom NSIS Modern Installer Script
; Aesthetic: Swiss Minimalist & Modern Desktop Architecture
; ==============================================================================

!include "FileFunc.nsh"

; Define custom branding text
BrandingText "LumiRead · Markdown & EPUB 双引擎现代化桌面阅读器"

!macro customInstall
  DetailPrint "正在配置 LumiRead 系统文件右键菜单与关联..."
  
  ; Register context menu "使用 LumiRead 打开" for Markdown
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\LumiRead" "" "使用 LumiRead 阅读"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\LumiRead" "Icon" "$INSTDIR\LumiRead.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\LumiRead\command" "" '"$INSTDIR\LumiRead.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.markdown\shell\LumiRead" "" "使用 LumiRead 阅读"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.markdown\shell\LumiRead" "Icon" "$INSTDIR\LumiRead.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.markdown\shell\LumiRead\command" "" '"$INSTDIR\LumiRead.exe" "%1"'

  ; Register context menu for EPUB
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\LumiRead" "" "使用 LumiRead 阅读"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\LumiRead" "Icon" "$INSTDIR\LumiRead.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\LumiRead\command" "" '"$INSTDIR\LumiRead.exe" "%1"'

  ; Register context menu for TXT
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.txt\shell\LumiRead" "" "使用 LumiRead 阅读"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.txt\shell\LumiRead" "Icon" "$INSTDIR\LumiRead.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.txt\shell\LumiRead\command" "" '"$INSTDIR\LumiRead.exe" "%1"'

  ; Notify Shell of association changes
  System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

!macro customUnInstall
  DetailPrint "正在清理 LumiRead 快捷菜单与注册表配置..."
  
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.md\shell\LumiRead"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.markdown\shell\LumiRead"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.epub\shell\LumiRead"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.txt\shell\LumiRead"

  System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

Name "PinBoard"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\PinBoard"
RequestExecutionLevel user
SetCompressor lzma
Icon "${ICON}"
UninstallIcon "${ICON}"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\PinBoard.exe"
!define MUI_WELCOMEPAGE_TITLE "Install PinBoard"
!define MUI_WELCOMEPAGE_TEXT "Set up Teacher Studio on this PC. You can practise offline or invite a class by QR code.$\r$\n$\r$\nClose any open PinBoard windows before continuing. Your library is kept separately from the app."
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mel6502.PinBoard"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "PinBoard"
VIAddVersionKey "FileDescription" "PinBoard Teacher Studio Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Mel6502-AI"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "This installer requires a 64-bit version of Windows."
    Abort
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /r "${APP}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\PinBoard.lnk" "$INSTDIR\PinBoard.exe"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "PinBoard"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "Mel6502-AI"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\PinBoard.exe"
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  Delete "$SMPROGRAMS\PinBoard.lnk"
  !include "${FILELIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST}"
SectionEnd

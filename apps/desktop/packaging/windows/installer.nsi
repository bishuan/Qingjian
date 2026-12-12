; 青简 Qingjian — Windows installer (NSIS 3, Unicode). Built by scripts/package.sh:
;
;   makensis -INPUTCHARSET UTF8 -DVERSION=0.3.1 -DVIVERSION=0.3.1.0 -DSRC=<dir> -DICON=<icon.ico>
;            -DWEBVIEW2=<MicrosoftEdgeWebview2Setup.exe> -DOUTFILE=<setup.exe> installer.nsi
;
; SRC holds qingjian-desktop.exe, LICENSE and README.txt.
;
; Default: for the current user in %LOCALAPPDATA%\Programs\Qingjian, no
; administrator rights. "All users" (Program Files, HKLM) asks for them by
; starting the installer again elevated. Start menu shortcut, optional desktop
; shortcut, "Open with" for books (the default program is never changed),
; an entry in Settings → Apps; the uninstaller keeps the library in
; %LOCALAPPDATA%\Qingjian unless asked to delete it. Installs the WebView2
; runtime with Microsoft's bootstrapper when it is missing.
;
; Command line:
;   setup.exe /S                       silent, current user
;   setup.exe /S /AllUsers             silent, all users (run elevated)
;   setup.exe /S /NoDesktopShortcut    without the desktop shortcut
;   setup.exe /D=C:\path               install folder (last argument)
;   uninstall.exe /S [/PURGE]          silent uninstall (/PURGE also deletes the library)

Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
SetCompressor /SOLID lzma

!macro Require NAME
  !ifndef ${NAME}
    !error "makensis -D${NAME}=… is required"
  !endif
!macroend
!insertmacro Require VERSION
!insertmacro Require VIVERSION
!insertmacro Require SRC
!insertmacro Require ICON
!insertmacro Require WEBVIEW2
!insertmacro Require OUTFILE

!define EXE "qingjian-desktop.exe"
!define DISPLAYNAME "青简 Qingjian"
!define PUBLISHER "bishuan"
!define URL "https://github.com/bishuan/Qingjian"
!define PROGID "Qingjian.Book"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Qingjian"
!define APPKEY "Software\Qingjian"
!define APPPATHS "Software\Microsoft\Windows\CurrentVersion\App Paths\${EXE}"
!define WEBVIEW2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define DATADIR "$LOCALAPPDATA\Qingjian" ; = internal/local.DataDir on Windows

Name "${DISPLAYNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Qingjian"
BrandingText "${DISPLAYNAME} ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

Var AllUsers    ; 1 = all users (HKLM, Program Files)
Var ModeFixed   ; 1 = /AllUsers or /CurrentUser given: no choice page
Var Elevated    ; 1 = started again elevated by the choice page
Var IsAdmin
Var CustomDir   ; /D= given
Var RadioUser
Var RadioAll

; ---------------------------------------------------------------- pages
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_NODESC

!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenElevated
!insertmacro MUI_PAGE_WELCOME
!define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
!define MUI_LICENSEPAGE_TEXT_BOTTOM "$(LicenseBottom)"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenElevated
!insertmacro MUI_PAGE_LICENSE "${SRC}\LICENSE"
Page custom ModePageCreate ModePageLeave
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

; English first: the fallback when the system language is neither.
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

; ---------------------------------------------------------------- strings
LangString ShortcutName ${LANG_ENGLISH} "Qingjian"
LangString ShortcutName ${LANG_SIMPCHINESE} "青简"
LangString AppDesc ${LANG_ENGLISH} "Reader for novels and comics"
LangString AppDesc ${LANG_SIMPCHINESE} "小说与漫画阅读器"
LangString TypeDesc ${LANG_ENGLISH} "E-book or comic"
LangString TypeDesc ${LANG_SIMPCHINESE} "电子书或漫画"
LangString SecApp ${LANG_ENGLISH} "Qingjian (required)"
LangString SecApp ${LANG_SIMPCHINESE} "青简（必需）"
LangString SecOpenWith ${LANG_ENGLISH} "Add to $\"Open with$\" for e-books and comics"
LangString SecOpenWith ${LANG_SIMPCHINESE} "加入电子书和漫画的「打开方式」"
LangString SecDesktop ${LANG_ENGLISH} "Desktop shortcut"
LangString SecDesktop ${LANG_SIMPCHINESE} "桌面快捷方式"
LangString SecData ${LANG_ENGLISH} "Also delete my library, reading progress and settings (%LOCALAPPDATA%\Qingjian)"
LangString SecData ${LANG_SIMPCHINESE} "同时删除我的书库、阅读进度和设置（%LOCALAPPDATA%\Qingjian）"
LangString LicenseBottom ${LANG_ENGLISH} "Qingjian is free software under the GNU GPL v3. You do not need to accept this license to use it; click Next to continue."
LangString LicenseBottom ${LANG_SIMPCHINESE} "青简是以 GNU GPL v3 发布的自由软件，使用它不需要接受此许可。点「下一步」继续。"
LangString ModeTitle ${LANG_ENGLISH} "Choose Installation Type"
LangString ModeTitle ${LANG_SIMPCHINESE} "选择安装方式"
LangString ModeSubtitle ${LANG_ENGLISH} "Who should Qingjian be installed for?"
LangString ModeSubtitle ${LANG_SIMPCHINESE} "为谁安装青简？"
LangString ModeUser ${LANG_ENGLISH} "Just for me (recommended; no administrator rights needed)"
LangString ModeUser ${LANG_SIMPCHINESE} "仅为我安装（推荐，不需要管理员权限）"
LangString ModeUserHint ${LANG_ENGLISH} "Installs to %LOCALAPPDATA%\Programs\Qingjian."
LangString ModeUserHint ${LANG_SIMPCHINESE} "安装到 %LOCALAPPDATA%\Programs\Qingjian。"
LangString ModeAll ${LANG_ENGLISH} "For all users of this computer (needs administrator rights)"
LangString ModeAll ${LANG_SIMPCHINESE} "为这台电脑的所有用户安装（需要管理员权限）"
LangString ModeAllHint ${LANG_ENGLISH} "Installs to Program Files\Qingjian. Each user still has their own library."
LangString ModeAllHint ${LANG_SIMPCHINESE} "安装到 Program Files\Qingjian。每个用户的书库仍各自独立。"
LangString NoElevation ${LANG_ENGLISH} "Administrator rights were not granted. Choose $\"Just for me$\" to install without them."
LangString NoElevation ${LANG_SIMPCHINESE} "没有获得管理员权限。选择「仅为我安装」可以不用管理员权限安装。"
LangString CloseApp ${LANG_ENGLISH} "Qingjian is running. Close it, then click Retry."
LangString CloseApp ${LANG_SIMPCHINESE} "青简正在运行。请先关闭它，然后点「重试」。"
LangString NeedWin10 ${LANG_ENGLISH} "Qingjian needs 64-bit Windows 10 or later."
LangString NeedWin10 ${LANG_SIMPCHINESE} "青简需要 64 位的 Windows 10 或更新版本。"
LangString WebView2Installing ${LANG_ENGLISH} "Installing the Microsoft Edge WebView2 runtime (needs an Internet connection)…"
LangString WebView2Installing ${LANG_SIMPCHINESE} "正在安装 Microsoft Edge WebView2 运行时（需要联网）…"
LangString WebView2Failed ${LANG_ENGLISH} "The Microsoft Edge WebView2 runtime could not be installed. Qingjian needs it to open its window: install it later from https://go.microsoft.com/fwlink/p/?LinkId=2124703"
LangString WebView2Failed ${LANG_SIMPCHINESE} "未能安装 Microsoft Edge WebView2 运行时，青简需要它才能打开窗口。请稍后从 https://go.microsoft.com/fwlink/p/?LinkId=2124703 下载安装。"

; ---------------------------------------------------------------- version info (the setup exe)
VIProductVersion "${VIVERSION}"
VIFileVersion "${VIVERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "Qingjian 青简"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "青简 Qingjian Setup"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "GPL-3.0-only"
VIAddVersionKey /LANG=${LANG_ENGLISH} "Comments" "${URL}"

; ---------------------------------------------------------------- helpers
!macro OpenWithExt EXT
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${EXE}\SupportedTypes" "${EXT}" ""
  WriteRegStr SHCTX "${APPKEY}\Capabilities\FileAssociations" "${EXT}" "${PROGID}"
!macroend
!macro RemoveOpenWithExt EXT
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
!macroend
!macro ForEachExt MACRO
  !insertmacro ${MACRO} ".epub"
  !insertmacro ${MACRO} ".cbz"
  !insertmacro ${MACRO} ".cbr"
  !insertmacro ${MACRO} ".cb7"
  !insertmacro ${MACRO} ".pdf"
  !insertmacro ${MACRO} ".txt"
  !insertmacro ${MACRO} ".mobi"
  !insertmacro ${MACRO} ".fb2"
!macroend

!macro CheckAdmin
  StrCpy $IsAdmin 0
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 == "Admin"
    StrCpy $IsAdmin 1
  ${EndIf}
!macroend

; The exe must not be running while it is replaced or removed.
!macro CloseRunning UN
Function ${UN}CloseRunning
  IfFileExists "$INSTDIR\${EXE}" 0 done
  retry:
  ClearErrors
  Delete "$INSTDIR\${EXE}"
  IfErrors 0 done
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(CloseApp)" /SD IDCANCEL IDRETRY retry
  Abort "$(CloseApp)"
  done:
FunctionEnd
!macroend
!insertmacro CloseRunning ""
!insertmacro CloseRunning "un."

; ---------------------------------------------------------------- sections
Section "$(SecApp)" SecApp
  SectionIn RO
  SetOutPath "$INSTDIR"
  Call CloseRunning
  File "${SRC}\${EXE}"
  File "/oname=LICENSE.txt" "${SRC}\LICENSE"
  File "${SRC}\README.txt"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  Call WebView2

  CreateShortCut "$SMPROGRAMS\$(ShortcutName).lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "$(AppDesc)"
  WriteRegStr SHCTX "${APPPATHS}" "" "$INSTDIR\${EXE}"

  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${DISPLAYNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "URLInfoAbout" "${URL}"
  WriteRegStr SHCTX "${UNINSTKEY}" "HelpLink" "${URL}/issues"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegStr SHCTX "${UNINSTKEY}" "ShortcutName" "$(ShortcutName)"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" $0
SectionEnd

; "Open with" only: OpenWithProgids + Applications\qingjian-desktop.exe +
; Default Apps capabilities. The default program of each type is left as is.
Section "$(SecOpenWith)" SecOpenWith
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "$(TypeDesc)"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\${EXE}" "FriendlyAppName" "$(ShortcutName)"
  WriteRegStr SHCTX "Software\Classes\Applications\${EXE}\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
  WriteRegStr SHCTX "Software\Classes\Applications\${EXE}\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr SHCTX "${APPKEY}\Capabilities" "ApplicationName" "$(ShortcutName)"
  WriteRegStr SHCTX "${APPKEY}\Capabilities" "ApplicationDescription" "$(AppDesc)"
  WriteRegStr SHCTX "${APPKEY}\Capabilities" "ApplicationIcon" '"$INSTDIR\${EXE}",0'
  !insertmacro ForEachExt OpenWithExt
  WriteRegStr SHCTX "Software\RegisteredApplications" "Qingjian" "${APPKEY}\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)' ; SHCNE_ASSOCCHANGED
SectionEnd

Section "$(SecDesktop)" SecDesktop
  CreateShortCut "$DESKTOP\$(ShortcutName).lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "$(AppDesc)"
SectionEnd

Section "un.$(SecApp)" UnSecApp
  SectionIn RO
  Call un.CloseRunning
  ReadRegStr $1 SHCTX "${UNINSTKEY}" "ShortcutName"
  ${If} $1 != ""
    Delete "$SMPROGRAMS\$1.lnk"
    Delete "$DESKTOP\$1.lnk"
  ${EndIf}
  Delete "$SMPROGRAMS\青简.lnk"
  Delete "$SMPROGRAMS\Qingjian.lnk"
  Delete "$DESKTOP\青简.lnk"
  Delete "$DESKTOP\Qingjian.lnk"

  !insertmacro ForEachExt RemoveOpenWithExt
  DeleteRegKey SHCTX "Software\Classes\${PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\${EXE}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Qingjian"
  DeleteRegKey SHCTX "${APPKEY}"
  DeleteRegKey SHCTX "${APPPATHS}"
  DeleteRegKey SHCTX "${UNINSTKEY}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd

; Off by default: the library survives an uninstall (and a reinstall finds it).
Section /o "un.$(SecData)" UnSecData
  SetShellVarContext current ; the library is per user, also for an all-users install
  RMDir /r "${DATADIR}"
SectionEnd

; ---------------------------------------------------------------- functions
Function SetMode
  ${If} $AllUsers == 1
    SetShellVarContext all
    StrCpy $INSTDIR "$PROGRAMFILES64\Qingjian"
  ${Else}
    SetShellVarContext current
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Qingjian"
  ${EndIf}
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "InstallLocation" ; upgrade in place
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  ${If} $CustomDir != ""
    StrCpy $INSTDIR $CustomDir
  ${EndIf}
FunctionEnd

; Start this installer again with administrator rights, for all users.
Function Elevate
  ClearErrors
  ExecShell "runas" "$EXEPATH" "/AllUsers /Elevated"
  ${If} ${Errors}
    MessageBox MB_ICONEXCLAMATION "$(NoElevation)" /SD IDOK
    Abort
  ${EndIf}
  Quit
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "$(NeedWin10)" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetRegView 64
  ${If} $INSTDIR != "$LOCALAPPDATA\Programs\Qingjian"
    StrCpy $CustomDir $INSTDIR ; /D=
  ${EndIf}
  StrCpy $AllUsers 0
  StrCpy $ModeFixed 0
  StrCpy $Elevated 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/AllUsers" $R1
  ${IfNot} ${Errors}
    StrCpy $AllUsers 1
    StrCpy $ModeFixed 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/CurrentUser" $R1
  ${IfNot} ${Errors}
    StrCpy $AllUsers 0
    StrCpy $ModeFixed 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/Elevated" $R1
  ${IfNot} ${Errors}
    StrCpy $Elevated 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/NoDesktopShortcut" $R1
  ${IfNot} ${Errors}
    SectionSetFlags ${SecDesktop} 0
  ${EndIf}
  !insertmacro CheckAdmin
  ${If} $AllUsers == 1
  ${AndIf} $IsAdmin == 0
    ${If} ${Silent}
      SetErrorLevel 740 ; ERROR_ELEVATION_REQUIRED
      Quit
    ${EndIf}
    Call Elevate
  ${EndIf}
  Call SetMode
FunctionEnd

Function SkipWhenElevated
  ${If} $Elevated == 1
    Abort
  ${EndIf}
FunctionEnd

Function ModePageCreate
  ${If} $ModeFixed == 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(ModeTitle)" "$(ModeSubtitle)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 0 8u 100% 12u "$(ModeUser)"
  Pop $RadioUser
  ${NSD_CreateLabel} 12u 22u 95% 18u "$(ModeUserHint)"
  Pop $0
  ${NSD_CreateRadioButton} 0 48u 100% 12u "$(ModeAll)"
  Pop $RadioAll
  ${NSD_CreateLabel} 12u 62u 95% 18u "$(ModeAllHint)"
  Pop $0
  ${If} $AllUsers == 1
    ${NSD_Check} $RadioAll
  ${Else}
    ${NSD_Check} $RadioUser
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function ModePageLeave
  ${NSD_GetState} $RadioAll $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $IsAdmin == 0
      Call Elevate ; quits, or stays on this page
    ${EndIf}
    StrCpy $AllUsers 1
  ${Else}
    StrCpy $AllUsers 0
  ${EndIf}
  Call SetMode
FunctionEnd

; Not as administrator after an elevated install: explorer.exe starts the app
; with the signed-in user's normal rights.
Function LaunchApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${EXE}"'
FunctionEnd

; WebView2 (Evergreen) is part of Windows 11 and of current Windows 10; the
; bootstrapper downloads and installs it only where it is missing.
Function WebView2
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${EndIf}
  SetRegView 64
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    DetailPrint "WebView2 $0"
    Return
  ${EndIf}
  DetailPrint "$(WebView2Installing)"
  InitPluginsDir
  File "/oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2}"
  StrCpy $1 -1
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
  ${If} $1 != 0
    DetailPrint "WebView2 bootstrapper: exit code $1"
    MessageBox MB_ICONEXCLAMATION "$(WebView2Failed)" /SD IDOK
  ${EndIf}
FunctionEnd

Function un.onInit
  SetRegView 64
  ; Installed for all users when HKLM's entry points here.
  ReadRegStr $0 HKLM "${UNINSTKEY}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} $0 == $INSTDIR
    !insertmacro CheckAdmin
    ${If} $IsAdmin == 0
      ${If} ${Silent}
        SetErrorLevel 740
        Quit
      ${EndIf}
      ClearErrors
      ExecShell "runas" "$INSTDIR\uninstall.exe"
      Quit
    ${EndIf}
    SetShellVarContext all
  ${Else}
    SetShellVarContext current
  ${EndIf}
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/PURGE" $R1
  ${IfNot} ${Errors}
    SectionSetFlags ${UnSecData} ${SF_SELECTED}
  ${EndIf}
FunctionEnd

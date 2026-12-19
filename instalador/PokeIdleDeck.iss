; Instalador do PokeIdleDeck (Inno Setup 6). Gere com scripts\gerar-instalador.ps1, que compila o deck antes.
; Instala só para o usuário atual (sem administrador) e traz o .NET dentro do .exe.
#ifndef Versao
  #error Use scripts\gerar-instalador.ps1
#endif
#define Exe "PokeIdleDeck.exe"

[Setup]
AppId={{7B0B6D5E-3C0B-4B57-9A52-2D9D1F6E8C41}
AppName=PokeIdleDeck
AppVersion={#Versao}
AppVerName=PokeIdleDeck {#Versao}
VersionInfoVersion={#Versao}
DefaultDirName={localappdata}\Programs\PokeIdleDeck
DefaultGroupName=PokeIdleDeck
DisableProgramGroupPage=yes
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
CloseApplications=no
SetupIconFile=..\src\PokeIdleDeck\app.ico
UninstallDisplayIcon={app}\{#Exe}
OutputBaseFilename=PokeIdleDeck-{#Versao}-instalador
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "ptbr"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#Origem}\{#Exe}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\PokeIdleDeck"; Filename: "{app}\{#Exe}"; Check: not WizardNoIcons
Name: "{autodesktop}\PokeIdleDeck"; Filename: "{app}\{#Exe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#Exe}"; Description: "{cm:LaunchProgram,PokeIdleDeck}"; Flags: nowait postinstall skipifsilent

[Code]
// O deck desta pasta está aberto? Trocar o .exe com ele aberto falharia, e fechar à força tiraria as contas do jogo.
function DeckAberto(Pasta: String): Boolean;
var
  Wmi, Servico, Processos, Processo, Caminho: Variant;
  I: Integer;
begin
  Result := False;
  try
    Wmi := CreateOleObject('WbemScripting.SWbemLocator');
    Servico := Wmi.ConnectServer('.', 'root\CIMV2');
    Processos := Servico.ExecQuery('SELECT ExecutablePath FROM Win32_Process WHERE Name=''{#Exe}''');
    for I := 0 to Processos.Count - 1 do
    begin
      Processo := Processos.ItemIndex(I);
      Caminho := Processo.ExecutablePath;
      if not VarIsNull(Caminho) then
        if CompareText(String(Caminho), AddBackslash(Pasta) + '{#Exe}') = 0 then Result := True;
    end;
  except
    Log('Não deu para listar os processos: ' + GetExceptionMessage);
  end;
end;

const
  AVISO = 'O PokeIdleDeck está aberto. Feche-o pelo X da janela (ou pelo ícone da bandeja) e tente de novo.';

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if DeckAberto(WizardDirValue) then Result := AVISO else Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  Result := not DeckAberto(ExpandConstant('{app}'));
  if not Result then SuppressibleMsgBox(AVISO, mbError, MB_OK, IDOK);
end;

// O "abrir junto com o Windows" é um atalho criado pelo próprio deck: sai junto, se for o desta instalação.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Atalho: String;
  Shell, Link: Variant;
begin
  if CurUninstallStep <> usPostUninstall then exit;
  Atalho := ExpandConstant('{userstartup}\PokeIdleDeck.lnk');
  if not FileExists(Atalho) then exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(Atalho);
    if CompareText(String(Link.TargetPath), ExpandConstant('{app}\{#Exe}')) = 0 then
      DeleteFile(Atalho);
  except
    Log('Atalho de inicialização: ' + GetExceptionMessage);
  end;
end;

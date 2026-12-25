# Копіює тему zrozumilo та встановлює Tutor plugin у середовище Tutor Open edX.
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ThemeSrc = Join-Path $ScriptDir 'zrozumilo'
$RepoRoot = Split-Path -Parent $ScriptDir

$tutor = Get-Command tutor -ErrorAction SilentlyContinue
if (-not $tutor) {
  Write-Error 'tutor не знайдено в PATH'
}

$Root = & tutor config printroot
$ThemeDir = Join-Path $Root 'env\build\openedx\themes\zrozumilo'

New-Item -ItemType Directory -Force -Path $ThemeDir | Out-Null
Copy-Item -Recurse -Force (Join-Path $ThemeSrc 'lms') $ThemeDir
Copy-Item -Force (Join-Path $ThemeSrc 'theme.conf') $ThemeDir

Write-Host "Тему скопійовано в: $ThemeDir"

$pip = Get-Command pip -ErrorAction SilentlyContinue
if ($pip) {
  & pip install -e $ScriptDir
  Write-Host "Plugin встановлено: pip install -e $ScriptDir"
  Write-Host 'Увімкніть: tutor plugins enable zrozumilo; tutor config save'
} else {
  Write-Warning "pip не знайдено — встановіть plugin вручну: pip install -e $ScriptDir"
}

Write-Host 'Далі (legacy LMS theme):'
Write-Host '  tutor local do settheme zrozumilo'
Write-Host '  tutor config save --set ZROZUMILOAI_WIDGET_JS_URL=https://chat.example.com/widget.js'
Write-Host '  tutor config save --set ZROZUMILOAI_WIDGET_TOKEN=wt_ВАШ_TOKEN'
Write-Host '  tutor images build openedx; tutor local restart'
Write-Host ''
Write-Host 'Learning MFE (Tutor 21+): див. TemplateTutor/mfe/README.md'
Write-Host "Repo root: $RepoRoot"

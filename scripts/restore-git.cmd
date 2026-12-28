@echo off
rem 恢复 Git 历史：从 git-history\gezhi.bundle 在当前工程目录（或指定目录）重建仓库。
rem
rem 用法：
rem   scripts\restore-git.cmd                            恢复当前工程目录
rem   scripts\restore-git.cmd <bundle> <目标目录>         指定 bundle 与目标目录
rem
rem 说明：
rem   - 目标目录里如果已经有 .git，脚本会停止，不会覆盖现有仓库。
rem   - 恢复会用 bundle 里的内容覆盖受版本管理的同名文件；node_modules、public 等被忽略的文件不受影响。
setlocal enabledelayedexpansion
chcp 65001 >nul

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "ROOT=%%~fI"

set "BUNDLE=%~1"
if "%BUNDLE%"=="" set "BUNDLE=%ROOT%\git-history\gezhi.bundle"

set "DEST=%~2"
if "%DEST%"=="" set "DEST=%ROOT%"
for %%I in ("%DEST%") do set "DEST=%%~fI"

where git >nul 2>nul
if errorlevel 1 (
  echo 未找到 git，请先安装 Git。
  exit /b 1
)

if not exist "%BUNDLE%" (
  echo 找不到 bundle 文件：%BUNDLE%
  echo 请先下载 git-history\gezhi.bundle，或用：scripts\restore-git.cmd ^<bundle 路径^> ^<目标目录^>
  exit /b 1
)

if not exist "%DEST%\" (
  echo 目标目录不存在：%DEST%
  exit /b 1
)

if exist "%DEST%\.git" (
  echo 目标目录已有 .git，停止以免覆盖现有仓库：%DEST%
  echo 如果确实要从 bundle 重建，请先自行删除或备份该目录下的 .git。
  exit /b 1
)

echo → 在 %DEST% 初始化仓库
git init -q "%DEST%"
if errorlevel 1 exit /b 1
git -C "%DEST%" symbolic-ref HEAD refs/heads/main
if errorlevel 1 exit /b 1

rem git bundle verify 需要在仓库内运行，所以在 git init 之后校验；失败时清掉刚建的 .git
echo → 校验 bundle：%BUNDLE%
git -C "%DEST%" bundle verify "%BUNDLE%"
if errorlevel 1 (
  echo bundle 校验失败，已删除刚创建的 .git。
  rmdir /s /q "%DEST%\.git"
  exit /b 1
)

echo → 载入 main 分支
rem 直接 fetch 到 refs/heads/* 会被 Git 拒绝（不能抓取到当前检出的分支），
rem 所以先放到临时的 refs/remotes/bundle/*，再把 main 指过去。
git -C "%DEST%" fetch -q "%BUNDLE%" "+refs/heads/*:refs/remotes/bundle/*" "+refs/tags/*:refs/tags/*"
if errorlevel 1 exit /b 1
git -C "%DEST%" show-ref --verify --quiet refs/remotes/bundle/main
if errorlevel 1 (
  echo bundle 里没有 main 分支。
  rmdir /s /q "%DEST%\.git"
  exit /b 1
)
git -C "%DEST%" update-ref refs/heads/main refs/remotes/bundle/main
if errorlevel 1 exit /b 1
git -C "%DEST%" reset -q --hard main
if errorlevel 1 exit /b 1
rem 清掉临时的 bundle/* 跟踪引用
git -C "%DEST%" for-each-ref --format="delete %%(refname)" refs/remotes/bundle > "%TEMP%\gezhi-bundle-refs.txt"
git -C "%DEST%" update-ref --stdin < "%TEMP%\gezhi-bundle-refs.txt"
del "%TEMP%\gezhi-bundle-refs.txt" >nul 2>nul

echo → 完成。最近的提交：
git -C "%DEST%" log --oneline -n 20
echo.
for /f %%N in ('git -C "%DEST%" rev-list --count main') do echo 全部提交数：%%N
endlocal

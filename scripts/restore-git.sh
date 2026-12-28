#!/usr/bin/env sh
# 恢复 Git 历史：从 git-history/gezhi.bundle 在当前工程目录（或指定目录）重建仓库。
#
# 用法：
#   sh scripts/restore-git.sh                          # 恢复当前工程目录
#   sh scripts/restore-git.sh <bundle> <目标目录>       # 指定 bundle 与目标目录
#
# 说明：
#   - 目标目录里如果已经有 .git，脚本会停止，不会覆盖现有仓库。
#   - 恢复会用 bundle 里的内容覆盖受版本管理的同名文件；node_modules/、public/ 等被忽略的文件不受影响。
#   - 需要 Git 2.28 及以上（未用 git init -b，旧版本也能跑）。
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

BUNDLE=${1:-"$ROOT/git-history/gezhi.bundle"}
DEST=${2:-"$ROOT"}

if ! command -v git >/dev/null 2>&1; then
  echo "未找到 git，请先安装 Git。" >&2
  exit 1
fi

if [ ! -f "$BUNDLE" ]; then
  echo "找不到 bundle 文件：$BUNDLE" >&2
  echo "请先下载 git-history/gezhi.bundle，或用：sh scripts/restore-git.sh <bundle 路径> <目标目录>" >&2
  exit 1
fi

# 转成绝对路径，避免 git -C 之后相对路径失效
BUNDLE_DIR=$(CDPATH= cd -- "$(dirname -- "$BUNDLE")" && pwd)
BUNDLE="$BUNDLE_DIR/$(basename -- "$BUNDLE")"

if [ ! -d "$DEST" ]; then
  echo "目标目录不存在：$DEST" >&2
  exit 1
fi
DEST=$(CDPATH= cd -- "$DEST" && pwd)

if [ -e "$DEST/.git" ]; then
  echo "目标目录已有 .git，停止以免覆盖现有仓库：$DEST" >&2
  echo "如果确实要从 bundle 重建，请先自行删除或备份该目录下的 .git。" >&2
  exit 1
fi

echo "→ 在 $DEST 初始化仓库"
git init -q "$DEST"
git -C "$DEST" symbolic-ref HEAD refs/heads/main

# git bundle verify 需要在仓库内运行，所以在 git init 之后校验；失败时清掉刚建的 .git
echo "→ 校验 bundle：$BUNDLE"
if ! git -C "$DEST" bundle verify "$BUNDLE"; then
  echo "bundle 校验失败，已删除刚创建的 .git。" >&2
  rm -rf "$DEST/.git"
  exit 1
fi

echo "→ 载入 main 分支"
# 直接 fetch 到 refs/heads/* 会被 Git 拒绝（不能抓取到当前检出的分支），
# 所以先放到临时的 refs/remotes/bundle/*，再把 main 指过去。
git -C "$DEST" fetch -q "$BUNDLE" "+refs/heads/*:refs/remotes/bundle/*" "+refs/tags/*:refs/tags/*"
if ! git -C "$DEST" show-ref --verify --quiet refs/remotes/bundle/main; then
  echo "bundle 里没有 main 分支。" >&2
  rm -rf "$DEST/.git"
  exit 1
fi
git -C "$DEST" update-ref refs/heads/main refs/remotes/bundle/main
git -C "$DEST" reset -q --hard main
# 清掉临时的 bundle/* 跟踪引用
git -C "$DEST" for-each-ref --format='delete %(refname)' refs/remotes/bundle | git -C "$DEST" update-ref --stdin

echo "→ 完成。最近的提交："
git -C "$DEST" log --oneline -n 20
echo
echo "全部提交数：$(git -C "$DEST" rev-list --count main)"

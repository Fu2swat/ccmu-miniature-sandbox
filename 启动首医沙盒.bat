@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules" (
  echo [1/2] 首次启动，正在安装依赖...
  call npm.cmd install
  if errorlevel 1 (
    echo 依赖安装失败，请检查 Node.js 与网络环境。
    pause
    exit /b 1
  )
)

echo [2/2] 正在启动首都医科大学 3D 移轴微缩沙盒...
start "" cmd /c "timeout /t 2 >nul & start http://localhost:5173"
call npx.cmd vite --port 5173
pause

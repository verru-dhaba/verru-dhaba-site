@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org , then double-click this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing, please wait...
  call npm install
)
if not exist .env (
  > .env echo PORT=3000
  >> .env echo WHATSAPP_NUMBER=919019934781
  >> .env echo ADMIN_USER=admin
  >> .env echo ADMIN_PASSWORD=admin12345
  >> .env echo REQUIRE_CUSTOMER_LOGIN=false
)
echo.
echo Opening http://localhost:3000/login.html
echo Admin login: admin / admin12345   (change it in the .env file)
echo Keep this window open while using the site. Close it to stop.
echo.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000/login.html"
node server.js
pause

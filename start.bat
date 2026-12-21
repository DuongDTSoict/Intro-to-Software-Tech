@echo off
setlocal EnableExtensions
chcp 65001 >nul
rem Build giao dien va may chu, roi chay tai http://localhost:%PORT%

where node >nul 2>&1 || (
  echo Khong tim thay Node.js. Hay cai Node.js 22.18+ ^(hoac 20+ khong chay test TS truc tiep^) roi thu lai.
  pause
  exit /b 1
)

set "PORT=3000"
if exist "%~dp0server\.env" (
  for /f "usebackq tokens=1,* delims==" %%A in (`findstr /r "^PORT=" "%~dp0server\.env"`) do (
    for /f "tokens=1" %%P in ("%%B") do set "PORT=%%~P"
  )
)

netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul && (
  echo Cong %PORT% dang duoc dung - co the may chu lan truoc van con chay.
  echo Hay dong cua so cmd dang chay may chu cu ^(hoac tat node.exe trong Task Manager^) roi chay lai start.bat.
  pause
  exit /b 1
)

cd /d "%~dp0web" || goto :error
if not exist node_modules call npm install || goto :error
call npm run build || goto :error

cd /d "%~dp0server" || goto :error
if not exist node_modules call npm install || goto :error
if not exist .env (
  copy /y .env.example .env.tmp >nul || goto :error
  node -e "const fs=require('fs'),c=require('crypto'),q=String.fromCharCode(34);let s=fs.readFileSync('.env.tmp','utf8');s=s.replace(/^JWT_SECRET=.*$/m,'JWT_SECRET='+q+c.randomBytes(32).toString('hex')+q).replace(/^JWT_REFRESH_SECRET=.*$/m,'JWT_REFRESH_SECRET='+q+c.randomBytes(32).toString('hex')+q);if(!/^DATA_KEY=/m.test(s))s+='\r\nDATA_KEY='+q+c.randomBytes(32).toString('hex')+q+'\r\n';fs.writeFileSync('.env.tmp',s);" || (del /q .env.tmp >nul 2>&1 & goto :error)
  move /y .env.tmp .env >nul || goto :error
)

call npx prisma generate || goto :error
call npx prisma db push --skip-generate || goto :error
call npm run db:seed || goto :error
call npm run build || goto :error

rem Mo trinh duyet sau khi server thuc su phan hoi HTTP 200 tren /api/auth/boot
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "$u='http://localhost:%PORT%/api/auth/boot'; for($i=0;$i -lt 60;$i++){ try{ $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){ Start-Process 'http://localhost:%PORT%/dang-nhap'; break } }catch{}; Start-Sleep -Milliseconds 500 }"
node dist\main.js || goto :error
goto :eof

:error
echo.
echo Co loi xay ra, xem thong bao phia tren.
pause
exit /b 1

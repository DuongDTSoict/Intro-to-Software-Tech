@echo off
chcp 65001 >nul
rem Build giao dien va may chu, roi chay tai http://localhost:3000
rem Cong 3000 dang co may chu cu chay thi trinh duyet se vao may chu cu (code cu, phien dang nhap cu).
netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul && (
  echo Cong 3000 dang duoc dung - co the may chu lan truoc van con chay.
  echo Hay dong cua so cmd dang chay may chu cu ^(hoac tat node.exe trong Task Manager^) roi chay lai start.bat.
  pause
  goto :eof
)
cd /d "%~dp0web"
if not exist node_modules call npm install
call npm run build || goto :error
cd /d "%~dp0server"
if not exist node_modules call npm install
if not exist .env (
  copy .env.example .env >nul
  node -e "const fs=require('fs'),c=require('crypto'),q=String.fromCharCode(34);let s=fs.readFileSync('.env','utf8');s=s.replace(/^JWT_SECRET=.*$/m,'JWT_SECRET='+q+c.randomBytes(32).toString('hex')+q).replace(/^JWT_REFRESH_SECRET=.*$/m,'JWT_REFRESH_SECRET='+q+c.randomBytes(32).toString('hex')+q);fs.writeFileSync('.env',s+'\r\nDATA_KEY='+q+c.randomBytes(32).toString('hex')+q+'\r\n');"
)
call npx prisma generate >nul
call npx prisma db push --skip-generate || goto :error
call npm run db:seed || goto :error
call npm run build || goto :error
start "" http://localhost:3000/dang-nhap
node dist\main.js
goto :eof
:error
echo Co loi xay ra, xem thong bao phia tren.
pause

@echo off
chcp 65001 >nul
rem Build giao dien va may chu, roi chay tai http://localhost:3000
cd /d "%~dp0web"
if not exist node_modules call npm install
call npm run build || goto :error
cd /d "%~dp0server"
if not exist node_modules call npm install
if not exist .env (
  copy .env.example .env >nul
  node -e "require('fs').appendFileSync('.env','\nDATA_KEY=\"'+require('crypto').randomBytes(32).toString('hex')+'\"\n')"
)
call npx prisma generate >nul
call npx prisma db push --skip-generate || goto :error
call npm run db:seed || goto :error
call npm run build || goto :error
start "" http://localhost:3000
node dist\main.js
goto :eof
:error
echo Co loi xay ra, xem thong bao phia tren.
pause

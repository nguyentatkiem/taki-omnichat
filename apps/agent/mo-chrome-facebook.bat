@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Đang mở các cửa sổ Chrome Facebook (Meta Business Suite) trực tiếp trên màn hình của bạn...
node -e "const fs=require('fs'),path=require('path'),{spawn}=require('child_process');const exe='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';const regFile=path.resolve('data/fb-chrome-boxes.json');const boxes=fs.existsSync(regFile)?(JSON.parse(fs.readFileSync(regFile,'utf8')).boxes||[]):[{id:'fb-1',dirName:'fb-chrome',port:9335},{id:'fb-2',dirName:'fb-chrome-2',port:9336}];for(const b of boxes){const dir=path.resolve('data',b.dirName);fs.mkdirSync(path.join(dir,'Default'),{recursive:true});console.log('-> Mở '+b.label+' ('+b.id+' - port '+b.port+')');const p=spawn(exe,['--user-data-dir='+dir,'--remote-debugging-port='+b.port,'--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check','--lang=vi','--window-size=1280,820','--start-minimized','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling','https://business.facebook.com/latest/home'],{detached:true,stdio:'ignore'});p.unref();}"
echo.
echo Đã mở xong! Hãy đăng nhập Facebook trong cửa sổ Chrome vừa hiện lên, sau đó quay lại http://localhost:5173/channels bấm "Kiểm tra đăng nhập" và "Quét Page Business Suite".
timeout /t 4 >nul


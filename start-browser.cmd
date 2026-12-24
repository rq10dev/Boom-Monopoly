@echo off
rem Opens a visible Edge window with DevTools on 127.0.0.1:9333 so REA can attach.
rem Complete the Cloudflare check yourself in this window.
set "EDGE=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
start "" "%EDGE%" --remote-debugging-address=127.0.0.1 --remote-debugging-port=9333 --user-data-dir="%~dp0.browser-profile" --no-first-run --new-window https://richup.io/

@echo off
set "target=%~1"
if "%target:~0,1%"=="~" set "target=%USERPROFILE%%target:~1%"
start "" "%target%"

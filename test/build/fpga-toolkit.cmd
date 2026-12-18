@echo off
call "d:\Programs\oss-cad-suite\environment.bat"
if errorlevel 1 exit /b %errorlevel%
openFPGALoader -b tangnano9k --reset

@echo off
rem Режим разработки: собирает бандлы и запускает Electron прямо из исходников,
rem без упаковки дистрибутива. Путь берётся от расположения этого файла,
rem поэтому папку проекта можно переносить куда угодно.
setlocal
cd /d "%~dp0code" || (echo Не найдена папка code рядом с этим файлом.& pause& exit /b 1)

if not exist "%~dp0node_modules" (
  echo Зависимости не установлены. Выполняю pnpm install...
  call pnpm install --frozen-lockfile || (echo Установка зависимостей не удалась.& pause& exit /b 1)
)

call pnpm desktop:dev
if errorlevel 1 (
  echo.
  echo Запуск завершился с ошибкой. Окно оставлено открытым, чтобы прочитать вывод.
  pause
)
endlocal

# NN Browser

Локальный десктопный помощник по поиску работы: собственный браузер на Electron
с изолированными аккаунтами, автооткликами на hh.ru через DeepSeek и CRM по
откликам. Всё хранится на компьютере пользователя.

## Состав

| Папка | Что это |
|---|---|
| `code/` | пакет приложения: runtime, Electron-оболочка, page-agent, промпты, скрипты сборки и релиза |
| `interface/` | пакет интерфейса: панель NN, стартовые мастера, настройки, дизайн-система |
| `shared/` | контракты, общие для обоих пакетов |
| `Assets/` | иконки, маскот, звуки — копируются в сборку рендерера |
| `Specifications/` | продуктовые и архитектурные контракты проекта |
| `tools/`, `patches/` | вспомогательные скрипты рабочего пространства и патчи зависимостей |
| `fixtures/` | сохранённый корпус страниц для проверки DOM-адаптеров (не в git из-за размера) |

## Запуск для разработки

```bash
pnpm install --frozen-lockfile
pnpm --dir code desktop:dev
```

Либо `NN Dev.cmd` в корне — он делает то же самое и не требует упаковки.

## Проверки

```bash
pnpm --dir code test
pnpm --dir code typecheck
pnpm --dir interface verify:ui
```

## Сборка дистрибутива

```bash
pnpm --dir code desktop:compile
pnpm --dir code desktop:pack
```

`desktop:compile` собирает бандлы, `desktop:pack` упаковывает приложение в
`code/release-desktop/win-unpacked`.

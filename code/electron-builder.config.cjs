/*
  Конфигурация РАСПРОСТРАНЯЕМОЙ сборки NN Browser.

  Этот файл нужен только для публичного релиза. Разработка (`desktop:dev`) и
  локальная упаковка (`desktop:pack`) сюда не заходят: они идут через
  `electron-builder.dev.config.cjs`, которому ни канал обновлений, ни
  сертификат не нужны. Отсутствие настроенного канала не может уронить
  dev-сборку — оно останавливает только выпуск дистрибутива.

  ─────────────────────────────────────────────────────────────────────────
  ЧТО НУЖНО ЗАПОЛНИТЬ ПЕРЕД ПЕРВЫМ ПУБЛИЧНЫМ РЕЛИЗОМ

  1. NN_UPDATE_URL — переменная окружения релизного CI.
     Публичный HTTPS-адрес каталога, куда выкладываются `latest.yml`,
     `NN-Browser-Setup-<version>.exe` и `NN-Browser-Setup-<version>.exe.blockmap`.
     Без учётных данных, без query и fragment, без IP-адреса и без внутренних
     доменов — это проверяет `scripts/release/publicUpdateUrl.cjs`.
     Пример: NN_UPDATE_URL=https://updates.example.com/nn-browser/

  2. build/windows-publisher-subject.txt — сейчас там заглушка
     `CN=NN Browser Publisher UNCONFIGURED`. Заменить на точный subject
     сертификата Authenticode. После первого публичного релиза его менять
     нельзя: смена издателя заставит пользователей переустанавливать браузер
     вручную вместо обновления поверх.

  3. CSC_LINK и CSC_KEY_PASSWORD (или WIN_CSC_*) — сертификат подписи,
     только через секреты CI, никогда не в репозитории.

  4. package.json version — заменить `0.0.0` на реальную семантическую версию.

  Проверить готовность, ничего не собирая: `pnpm desktop:release:check`.

  ─────────────────────────────────────────────────────────────────────────
  ЧТО ПОЛЬЗОВАТЕЛЬ УВИДИТ ПОСЛЕ ЭТОГО

  Установщик per-user и oneClick, поэтому обновление ставится поверх, без
  UAC и без удаления предыдущей версии. `electron-updater` проверяет канал
  через 12 секунд после старта и далее каждые 6 часов, но ничего не качает и
  не устанавливает без явного действия пользователя, а установка ещё и ждёт
  простоя очереди мутаций. Рядом с установщиком обязательно публиковать
  `.blockmap` — иначе каждое обновление будет полной закачкой пакета вместо
  разностной. Наличие blockmap проверяется в `verifyWindowsArtifacts.cjs`.
*/

const { createDesktopBuilderConfig } = require("./scripts/release/createDesktopBuilderConfig.cjs");
const { parsePublicUpdateUrl } = require("./scripts/release/publicUpdateUrl.cjs");
const { readPinnedPublisher } = require("./scripts/release/readPinnedPublisher.cjs");

const updateUrlValue = process.env.NN_UPDATE_URL?.trim();
if (!updateUrlValue) {
  throw new Error(
    "NN_UPDATE_URL is required for every distributable desktop build. "
    + "Set it to the public HTTPS directory that will host latest.yml, the installer and its .blockmap. "
    + "Development and local packaging use electron-builder.dev.config.cjs and do not need it.",
  );
}

module.exports = createDesktopBuilderConfig({
  distribution: true,
  publisherName: readPinnedPublisher(),
  updateUrl: parsePublicUpdateUrl(updateUrlValue).href,
});

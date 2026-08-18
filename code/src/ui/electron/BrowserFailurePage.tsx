import { CircleAlert, Home, RotateCw } from "lucide-react";

import type { DesktopNavigationState, NavigationAction } from "../../desktop/contracts";

type BrowserFailure = NonNullable<DesktopNavigationState["failure"]>;

export function BrowserFailurePage({ failure, onNavigate }: {
  failure: BrowserFailure;
  onNavigate: (action: NavigationAction) => Promise<boolean>;
}) {
  const copy = failureCopy(failure);
  return (
    <section className="browser-failure-page" role="alert" aria-labelledby="browser-failure-title">
      <span className="browser-failure-icon" aria-hidden="true"><CircleAlert size={30} /></span>
      <h1 id="browser-failure-title">{copy.title}</h1>
      <p>{copy.message}</p>
      {failure.kind === "load-failed" && failure.origin ? <code>{failure.origin}</code> : null}
      <div>
        {failure.retryable ? <button type="button" className="browser-failure-primary" onClick={() => void onNavigate("retry")}><RotateCw aria-hidden="true" size={17} /> Повторить</button> : null}
        <button type="button" onClick={() => void onNavigate("home")}><Home aria-hidden="true" size={17} /> На главную</button>
      </div>
      <details>
        <summary>Технические сведения</summary>
        <p>{failure.kind === "load-failed" ? `${failure.errorDescription} (${failure.errorCode})` : `${failure.reason} (${failure.exitCode})`}</p>
      </details>
    </section>
  );
}

function failureCopy(failure: BrowserFailure): { title: string; message: string } {
  if (failure.kind === "renderer-gone") {
    if (failure.reason === "oom") return { title: "Странице не хватило памяти", message: "Закройте ненужные вкладки и повторите загрузку." };
    return failure.retryable
      ? { title: "Страница аварийно закрылась", message: "Аккаунт и данные входа сохранены. Можно безопасно повторить загрузку." }
      : { title: "Страница закрылась", message: "Откройте главную страницу аккаунта и продолжите работу." };
  }
  if (failure.errorDescription === "ERR_INTERNET_DISCONNECTED") return { title: "Нет подключения к интернету", message: "Проверьте сеть и повторите загрузку." };
  if (failure.errorDescription === "ERR_NAME_NOT_RESOLVED") return { title: "Не удалось найти сайт", message: "Проверьте адрес или повторите попытку через несколько секунд." };
  if (failure.errorDescription === "ERR_CONNECTION_TIMED_OUT") return { title: "Сайт отвечает слишком долго", message: "Проверьте подключение и повторите загрузку." };
  if (failure.errorDescription === "ERR_CERT_DATE_INVALID") return { title: "Системное время или сертификат сайта неверны", message: "Проверьте дату и время Windows. Если они верны, не вводите на сайте личные данные." };
  if (failure.errorDescription === "ERR_CERT_AUTHORITY_INVALID") return { title: "Сертификат сайта не подтверждён", message: "Соединение нельзя считать доверенным. Обратитесь к владельцу сайта или в поддержку вашей организации." };
  if (failure.errorDescription === "ERR_CERT_COMMON_NAME_INVALID") return { title: "Сертификат выдан другому сайту", message: "Проверьте адрес. Не вводите пароль или платёжные данные на этой странице." };
  if (failure.errorDescription.startsWith("ERR_CERT_")) return { title: "Не удалось проверить безопасность соединения", message: "Проверьте адрес и системное время. Если ошибка сохраняется, не продолжайте работу с сайтом." };
  return { title: "Страница не открылась", message: "Сайт или сеть временно недоступны. Повторите загрузку." };
}

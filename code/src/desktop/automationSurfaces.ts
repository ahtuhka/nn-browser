import { ACCOUNT_SPACE_KINDS, type AccountSpaceKind } from "./contracts";
import { PAGE_AGENT_TARGETS, type PageAgentTarget } from "./pageAgentProtocol";

/*
  Реестр хостов, на которых работает автоматизация NN.

  Зачем он существует отдельно: любой продуктовый хост обязан быть выведен
  из-под блокировщика рекламы. DOM-ридеры читают живую страницу, и вырезанный
  узел или зарезанный XHR гидрации выглядел бы как дрейф DOM-сигнатур, а не как
  работа блокировщика. Полагаться на то, что автор нового поставщика вспомнит
  про блокировщик, нельзя — поэтому забыть здесь невозможно тремя способами
  сразу.

  1. Ключи проверяются типом. `satisfies Record<PageAgentTarget |
     AccountSpaceKind, ...>` не даст собрать проект, если появилась новая
     площадка page-agent или новый вид Account Space без записи здесь: не
     хватает ключа — ошибка компиляции, лишний ключ — тоже ошибка.

  2. Пустой список не проходит. Тип значения — непустой кортеж, поэтому
     отделаться `yandex_forms: []` не выйдет.

  3. Литералы адресов проверяются аудитом. `pnpm audit:automation-hosts`
     собирает все `https://…` из адаптеров, page-agent и main-процесса и падает,
     если встреченный хост не покрыт этим реестром. Это ловит и тот случай,
     когда поставщика добавили вообще без площадки page-agent.

  ДОБАВЛЯЯ НОВОГО ПОСТАВЩИКА ИИ, АГРЕГАТОР ВАКАНСИЙ ИЛИ АНКЕТНУЮ ПЛОЩАДКУ
  (например, Яндекс Формы) — впишите его хосты сюда. Достаточно доменов второго
  уровня: поддомены покрываются автоматически.
*/

type HostSuffixes = readonly [string, ...string[]];

export const AUTOMATION_SURFACE_HOSTS = {
  hh: ["hh.ru"],
  deepseek: ["deepseek.com"],
  google_forms: ["docs.google.com", "forms.gle"],
} as const satisfies Record<PageAgentTarget | AccountSpaceKind, HostSuffixes>;

/*
  Хосты входа. Страницы аутентификации не принадлежат ни одной площадке
  автоматизации, но фильтровать их так же нельзя: вход через Google уже показал
  себя как хрупкий путь, и вырезанный запрос стоил бы пользователю аккаунта,
  а не рекламы.
*/
export const AUTHENTICATION_HOST_SUFFIXES: HostSuffixes = ["accounts.google.com"];

export const UNFILTERED_DOCUMENT_HOST_SUFFIXES: readonly string[] = [
  ...Object.values(AUTOMATION_SURFACE_HOSTS).flat(),
  ...AUTHENTICATION_HOST_SUFFIXES,
];

/* Перечислимые ключи реестра — для тестов и аудита, которым нужен рантайм. */
export const AUTOMATION_SURFACE_IDS: readonly string[] = [...new Set<string>([...PAGE_AGENT_TARGETS, ...ACCOUNT_SPACE_KINDS])];

export function normalizeHostname(value: string): string {
  return value.replace(/^\[|\]$/gu, "").replace(/\.+$/u, "").toLowerCase();
}

export function matchesHostSuffix(hostname: string, suffixes: readonly string[]): boolean {
  const normalized = normalizeHostname(hostname);
  return suffixes.some((suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`));
}

export function isUnfilteredDocumentHost(hostname: string): boolean {
  return matchesHostSuffix(hostname, UNFILTERED_DOCUMENT_HOST_SUFFIXES);
}

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, resolve } from "node:path";
import { AUTOMATION_SURFACE_HOSTS, AUTHENTICATION_HOST_SUFFIXES, matchesHostSuffix, normalizeHostname } from "../../src/desktop/automationSurfaces";

/*
  Аудит: ни один продуктовый хост не должен остаться вне реестра
  `automationSurfaces.ts`, потому что реестр — единственное, что выводит
  площадки автоматизации из-под блокировщика рекламы.

  Проверка идёт по литералам адресов, а не по именам модулей: новый поставщик
  ИИ, агрегатор вакансий или анкетная площадка неизбежно приносят с собой
  `https://…` в адаптере, page-agent или координаторе main-процесса. Если его
  хост не покрыт реестром — сборка останавливается здесь, до того как продукт
  начнёт резать рекламные правила на рабочей странице.

  Аудит намеренно смотрит только на исходники продукта. Тесты, фикстуры и
  диагностические скрипты живут по своим правилам и рекламу не автоматизируют.
*/

const projectRoot = process.cwd();

const scannedRoots = ["src/adapters", "src/page-agent", "src/domain", "electron"];

/* Адреса, которые встречаются в продуктовом коде, но не являются площадкой
   автоматизации. Каждая запись — с причиной; список должен оставаться коротким.
   Попадание сюда означает «на этом хосте блокировщик работает штатно». */
const NON_AUTOMATION_HOSTS = new Map<string, string>([
  ["*", "wildcard в match-паттернах webRequest, а не хост"],
  ["www.google.com", "поиск по выделенному тексту из контекстного меню: обычная страница, которую пользователь открывает сам"],
]);

export type AutomationHostViolation = { hostname: string; files: string[] };

type HostReference = { file: string; hostname: string };

export function collectUnregisteredHosts(sources: Array<{ file: string; source: string }>): AutomationHostViolation[] {
  const registeredSuffixes = [...Object.values(AUTOMATION_SURFACE_HOSTS).flat(), ...AUTHENTICATION_HOST_SUFFIXES];
  const unregistered = new Map<string, Set<string>>();
  for (const entry of sources) {
    for (const reference of hostReferences(entry.file, entry.source)) {
      if (NON_AUTOMATION_HOSTS.has(reference.hostname)) continue;
      if (matchesHostSuffix(reference.hostname, registeredSuffixes)) continue;
      const files = unregistered.get(reference.hostname) ?? new Set<string>();
      files.add(reference.file);
      unregistered.set(reference.hostname, files);
    }
  }
  return [...unregistered]
    .map(([hostname, files]) => ({ hostname, files: [...files].sort() }))
    .sort((left, right) => left.hostname.localeCompare(right.hostname));
}

function walk(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function isProductSource(path: string): boolean {
  const normalized = path.replaceAll("\\", "/");
  return normalized.endsWith(".ts")
    && !/\.(?:test|spec)\.ts$/u.test(normalized)
    && !normalized.includes("/__tests__/")
    && !normalized.includes("/testing/");
}

function hostReferences(file: string, source: string): HostReference[] {
  /* Комментарии выкидываются: ссылки на документацию — не площадки продукта.
     Двойной слэш после двоеточия не трогаем, иначе `https://` сам себя
     вырезал бы вместе со всем адресом. */
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:])\/\/.*$/gmu, "$1");
  return [...code.matchAll(/https:\/\/([a-z0-9.*_-]+)/giu)].map((match) => ({ file, hostname: normalizeHostname(match[1]) }));
}

export function runAutomationSurfaceHostsAudit(): void {
  const sources = scannedRoots
    .flatMap((root) => walk(resolve(projectRoot, root)))
    .filter(isProductSource)
    .map((file) => ({ file: relative(projectRoot, file).replaceAll("\\", "/"), source: readFileSync(file, "utf8") }));
  const violations = collectUnregisteredHosts(sources);

  console.log(JSON.stringify({
    audit: "automation_surface_hosts",
    scannedRoots,
    scannedSourceFiles: sources.length,
    registeredSurfaces: Object.fromEntries(Object.entries(AUTOMATION_SURFACE_HOSTS).map(([id, hosts]) => [id, [...hosts]])),
    authenticationHosts: [...AUTHENTICATION_HOST_SUFFIXES],
    violations,
  }, null, 2));

  if (violations.length > 0) {
    console.error("");
    console.error("Хост продуктового кода не заведён в src/desktop/automationSurfaces.ts.");
    console.error("Пока его там нет, блокировщик рекламы будет работать на этой площадке и может резать её собственные запросы.");
    for (const violation of violations) console.error(`- ${violation.hostname}: ${violation.files.join(", ")}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runAutomationSurfaceHostsAudit();

import type { RouteOutcome } from "../ai/RouteOutcome";
import type { CandidateProfile } from "../profile/CandidateProfile";

export const FIT_CONTRACT_CHECK_KINDS = ["HARD", "SOFT"] as const;
export type FitContractCheckKind = (typeof FIT_CONTRACT_CHECK_KINDS)[number];

export const FIT_CONTRACT_VERDICTS = ["PASS", "FAIL", "PARTIAL", "UNKNOWN", "NA"] as const;
export type FitContractVerdict = (typeof FIT_CONTRACT_VERDICTS)[number];

export const FIT_CONTRACT_TEMPLATE_LIBRARY = [
  ["work_format_fit", "Формат работы", "Где и как можно работать"],
  ["min_guaranteed_pay", "Гарантированная оплата", "Минимальная гарантированная сумма"],
  ["pay_structure_fit", "Схема оплаты", "Какая часть дохода гарантирована"],
  ["values_filter", "Ограничения", "Недопустимые продукты, отрасли и практики"],
  ["domain_fit", "Сфера работы", "Подходящие и неподходящие области"],
  ["role_feasible", "Подходит ли роль", "Можно ли выполнять эту работу с текущим опытом"],
  ["workload_fit", "Нагрузка", "Допустимая интенсивность и контроль"],
  ["schedule_fit", "График", "Допустимое время и режим работы"],
  ["employment_terms_fit", "Условия оформления", "Подходящий вид договора и занятости"],
  ["location_fit", "Место работы", "Допустимые города и поездки"],
  ["language_fit", "Язык", "Требования к рабочему языку"],
  ["career_fit", "Развитие", "Соответствие карьерным целям"],
  ["company_type_fit", "Тип компании", "Подходящие и неподходящие работодатели"],
] as const;

export type FitContractTemplateSlug = (typeof FIT_CONTRACT_TEMPLATE_LIBRARY)[number][0];

/*
  Имя критерия.

  Критерии придумывает не разработчик, а ИИ по рассказу кандидата: если
  человеку важна защита кенгуру, появляется `kangaroo_protection`, и под этим
  именем заводится колонка в базе, задаётся вопрос в промпте и рисуется
  карточка. Поэтому список имён открыт — закрытый словарь означал бы, что
  требования кандидата приходится втискивать в безликие custom_1, custom_2, а
  при пересборке правил тот же слот доставался бы другому требованию, и
  история критерия разъезжалась бы.

  Имя становится именем колонки, поэтому проверяется строго: только строчная
  латиница и цифры, слова через одно подчёркивание. Двойное подчёркивание
  запрещено — им помечаются соседние колонки наблюдений (`__band`, `__num`,
  `__tag`), и имя критерия не должно с ними столкнуться.
*/
export type FitContractSlug = FitContractTemplateSlug | (string & {});

export const FIT_CONTRACT_SLUG_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
export const FIT_CONTRACT_SLUG_MIN_LENGTH = 3;
export const FIT_CONTRACT_SLUG_MAX_LENGTH = 40;

/* Слова машинных блоков первой стадии: критерий с таким именем сделал бы
   разбор ответа неоднозначным. */
const FIT_CONTRACT_RESERVED_SLUGS = new Set([
  "pay", "pay_start", "pay_end", "facts", "facts_start", "facts_end",
  "fit_detail", "fit_detail_start", "fit_detail_end", "fit_capsule",
  "fit_capsule_start", "fit_capsule_end", "route", "odds", "why",
  "fit_contract_start", "fit_contract_end", "ev", "buy", "floor", "typical",
  "dream", "cur", "net", "trust", "strings", "perks", "format", "biz",
  "sector", "job", "seller", "load", "reasons",
]);

/*
  Чем меряется проверка.

  Вердикт PASS/FAIL/PARTIAL/UNKNOWN/NA есть у каждой проверки — он решает
  маршрут. Но одного вердикта мало, чтобы после тысячи вакансий сказать
  человеку что-то осмысленное: «62% не дотягивают по деньгам» скрывает,
  насколько не дотягивают, а «40% мимо по росту» скрывает, что у трети роста
  нет вовсе, а у остальных он боковой.

  Поэтому проверка объявляет, что именно наблюдать сверх вердикта:

  - `binary`    — «да или нет», больше измерять нечего (халяль, удалёнка);
  - `threshold` — есть число и порог: наблюдаем само число (деньги, часы);
  - `scale`     — упорядоченные ступени от худшей к лучшей (рост, нагрузка);
  - `category`  — из какой области/типа вакансия (сфера, тип компании);
  - `composite` — вердикт складывается из нескольких сигналов сразу, отдельное
                  наблюдение бессмысленно.

  Тип определяет всё дальше по цепочке: какую строку просить у модели, что
  примет распознавалка, как считается агрегат и какой карточкой это рисуется.
  Поле необязательное: контракты, собранные до этой типизации, читаются как
  `binary` и продолжают работать.
*/
export const FIT_CONTRACT_MEASUREMENTS = ["binary", "threshold", "scale", "category", "composite"] as const;
export type FitContractMeasurement = (typeof FIT_CONTRACT_MEASUREMENTS)[number];

export const FIT_CONTRACT_MAX_BANDS = 5;

export type FitContractCheck = {
  slug: FitContractSlug;
  kind: FitContractCheckKind;
  label: string;
  criterion: string;
  measurement?: FitContractMeasurement;
  /** Для `scale`: ступени от худшей к лучшей, 2..5 штук. */
  bands?: string[];
  /** Для `threshold`: единица наблюдаемого числа, например RUB или «часов в неделю». */
  unit?: string;
  /*
    Глагольная фраза в третьем лице множественного числа, согласованная со
    словом «вакансии»: «учитывают пользу для общества», «предполагают карьерный
    рост». Из неё дашборд механически собирает обе стороны — «27% предполагают
    карьерный рост» и «57% не учитывают пользу для общества», — не обращаясь к
    ИИ на каждый показ. Пишется компилятором один раз и замораживается в
    ревизии вместе с проверками.
  */
  phrase?: string;
};

export function fitContractMeasurementOf(check: Pick<FitContractCheck, "measurement">): FitContractMeasurement {
  return check.measurement ?? "binary";
}

export type FitContractDraft = {
  checks: FitContractCheck[];
  params: Record<string, string>;
  notes: string[];
};

export type FitContractBindingEvidence = {
  attemptNumber: number;
  deepSeekSpaceId: string;
  promptHash: string;
  submittedPromptHash: string;
  answerHash: string;
  assistantAnswerIndex: number;
  preSubmitAssistantCount: number;
  answerSourceMode: "assistant_main_final" | "fixture_bound_answer";
};

export type FitContractSource = "compiled" | "compiled_edited" | "manual";

export type FitContractRevision = FitContractDraft & {
  contractRev: number;
  candidateProfileId: string;
  profileSha256: `sha256:${string}`;
  source: FitContractSource;
  confirmedAt: string;
  compilerPromptHash: string | null;
  bindingEvidence: FitContractBindingEvidence[];
};

export type FitContractConfirmation = FitContractDraft & {
  candidateProfileId: string;
  profileSha256: `sha256:${string}`;
  source: FitContractSource;
  compilerPromptHash: string | null;
  bindingEvidence: FitContractBindingEvidence[];
};

export type FitContractProfileInput = Pick<
  CandidateProfile,
  "searchStrategy" | "marketOffer" | "desiredPrice" | "stopFactors" | "contacts" | "coverLetterStylePreferences"
>;

export type FitContractCompileInput = {
  candidateProfile: FitContractProfileInput;
  aiConsentAccepted: boolean;
};

export type FitContractCompilation =
  | {
      accepted: true;
      draft: FitContractDraft;
      compilerPromptHash: string;
      bindingEvidence: FitContractBindingEvidence[];
      candidateProfileId: string;
      profileSha256: `sha256:${string}`;
    }
  | {
      accepted: false;
      reason: "fit_contract_compile_failed";
      diagnostics: Array<{
        reason: "fit_contract_malformed" | "fit_contract_invalid";
        line?: number;
        detail: string;
      }>;
      compilerPromptHash: string;
      bindingEvidence: FitContractBindingEvidence[];
    };

export type FitContractConfirmInput = {
  candidateProfile: FitContractProfileInput;
  draft: FitContractDraft;
  source: FitContractSource;
  compilerPromptHash: string | null;
  bindingEvidence: FitContractBindingEvidence[];
};

export type SessionFitContract = Pick<
  FitContractRevision,
  "contractRev" | "candidateProfileId" | "profileSha256" | "checks" | "params"
>;

/*
  Вердикт решает маршрут; необязательное наблюдение живёт рядом и нужно только
  агрегату. Отсутствие наблюдения никогда не меняет вердикт: вакансия, где
  число не названо, — это по-прежнему UNKNOWN по вердикту, просто без числа.
*/
export type FitContractCheckResult = {
  slug: FitContractSlug;
  kind: FitContractCheckKind;
  verdict: FitContractVerdict;
  /** `scale`: ступень из объявленных в контракте, точным написанием. */
  band?: string;
  /** `threshold`: наблюдённое число в единице проверки. */
  value?: number;
  /** `category`: короткая метка области, как её назвала модель. */
  tag?: string;
};

export const FIT_CONTRACT_MAX_TAG_LENGTH = 24;

export type FitContractStage1Detail = {
  checks: FitContractCheckResult[];
  odds: "HIGH" | "MID" | "LOW" | "UNKNOWN";
  why: string;
};

export function fitContractIsStale(contract: FitContractRevision | null | undefined, candidateProfileId: string): boolean {
  return Boolean(contract && contract.candidateProfileId !== candidateProfileId);
}

export function deriveFitContractRoute(checks: readonly FitContractCheckResult[]): RouteOutcome {
  if (checks.some((check) => check.kind === "HARD" && check.verdict === "FAIL")) return "ROUTE_BAD";
  if (checks.some((check) => check.kind === "SOFT" && check.verdict === "FAIL")
    || checks.some((check) => check.verdict === "PARTIAL" || check.verdict === "UNKNOWN")) return "ROUTE_MEH";
  return "ROUTE_GOOD";
}

export function isFitContractSlug(value: string): value is FitContractSlug {
  return typeof value === "string"
    && value.length >= FIT_CONTRACT_SLUG_MIN_LENGTH
    && value.length <= FIT_CONTRACT_SLUG_MAX_LENGTH
    && FIT_CONTRACT_SLUG_PATTERN.test(value)
    && !FIT_CONTRACT_RESERVED_SLUGS.has(value);
}

/*
  Имя для проверки, добавленной руками. Имя должно пережить пересборку правил
  и остаться узнаваемым, поэтому берётся из названия, которое дал человек:
  «Защита кенгуру» → `zashchita_kenguru`. Если название нелатинское настолько,
  что имени не получилось, или такое имя уже занято, берётся свободный
  `custom_N` — но никогда тот, что уже использовался под другой смысл.
*/
const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y",
  ь: "", э: "e", ю: "yu", я: "ya",
};

export function fitContractSlugFromLabel(label: string, taken: Iterable<string>): FitContractSlug {
  const used = new Set(taken);
  const transliterated = [...label.toLowerCase()]
    .map((symbol) => CYRILLIC_TO_LATIN[symbol] ?? (/[a-z0-9]/u.test(symbol) ? symbol : " "))
    .join("")
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .join("_")
    .slice(0, FIT_CONTRACT_SLUG_MAX_LENGTH)
    .replace(/_+$/u, "");
  if (isFitContractSlug(transliterated) && !used.has(transliterated)) return transliterated;
  let index = 1;
  while (used.has(`custom_${index}`)) index += 1;
  return `custom_${index}`;
}

export function fitContractTemplate(slug: string): (typeof FIT_CONTRACT_TEMPLATE_LIBRARY)[number] | undefined {
  return FIT_CONTRACT_TEMPLATE_LIBRARY.find(([candidate]) => candidate === slug);
}

/*
  Ступени, единица и фраза — это оформление: они нужны дашборду и ничего не
  решают в маршруте. Поэтому кривое оформление никогда не стоит человеку
  контракта целиком: испорченное убирается, шкала без внятных ступеней
  становится обычной проверкой, а сами требования и критерии остаются как
  были. Что именно убрали — возвращается наружу, чтобы это попало в журнал,
  а не исчезло молча.
*/
export type FitContractDecorationAdjustment = {
  slug: FitContractSlug;
  dropped: "bands" | "unit" | "phrase" | "measurement";
  reason: string;
};

function validBands(bands: unknown): bands is string[] {
  return Array.isArray(bands)
    && bands.length >= 2
    && bands.length <= FIT_CONTRACT_MAX_BANDS
    && new Set(bands).size === bands.length
    && bands.every((band) => typeof band === "string" && band.length >= 1 && band.length <= 40 && !/[\r\n|]/u.test(band));
}

function validUnit(unit: unknown): unit is string {
  return typeof unit === "string" && unit.length >= 1 && unit.length <= 24 && !/[\r\n|]/u.test(unit);
}

/* Отрицание к фразе подставляет дашборд, поэтому фраза, уже начинающаяся с
   «не», дала бы «не не учитывают» — такую не берём. */
function validPhrase(phrase: unknown): phrase is string {
  return typeof phrase === "string"
    && phrase.length >= 1
    && phrase.length <= 80
    && !/[\r\n|]/u.test(phrase)
    && !/^не\s/iu.test(phrase.trim());
}

export function normalizeFitContractDecoration(
  checks: readonly FitContractCheck[],
): { checks: FitContractCheck[]; adjustments: FitContractDecorationAdjustment[] } {
  const adjustments: FitContractDecorationAdjustment[] = [];
  const drop = (slug: FitContractSlug, dropped: FitContractDecorationAdjustment["dropped"], reason: string) => {
    adjustments.push({ slug, dropped, reason });
  };
  const normalized = checks.map((check) => {
    const next: FitContractCheck = { slug: check.slug, kind: check.kind, label: check.label, criterion: check.criterion };
    let measurement = fitContractMeasurementOf(check);
    if (!FIT_CONTRACT_MEASUREMENTS.includes(measurement)) {
      drop(check.slug, "measurement", `неизвестная мерка «${String(check.measurement)}», считаем проверку бинарной`);
      measurement = "binary";
    }
    if (measurement === "scale") {
      if (validBands(check.bands)) next.bands = [...check.bands];
      else {
        drop(check.slug, "measurement", check.bands === undefined
          ? "шкала без ступеней, считаем проверку бинарной"
          : "ступени шкалы заданы неверно, считаем проверку бинарной");
        measurement = "binary";
      }
    } else if (check.bands !== undefined) {
      drop(check.slug, "bands", "ступени у не-шкальной проверки");
    }
    if (check.unit !== undefined) {
      if (measurement === "threshold" && validUnit(check.unit)) next.unit = check.unit;
      else drop(check.slug, "unit", measurement === "threshold" ? "единица заданa неверно" : "единица у проверки без числа");
    }
    if (check.phrase !== undefined) {
      if (validPhrase(check.phrase)) next.phrase = check.phrase;
      else drop(check.slug, "phrase", "фраза для отчёта не годится, заголовок соберём по имени проверки");
    }
    if (measurement !== "binary" || check.measurement !== undefined) next.measurement = measurement;
    return next;
  });
  return { checks: normalized, adjustments };
}

/*
  Ступени обязательны ровно для `scale` и запрещены всем остальным: карточка
  шкалы без ступеней нарисоваться не сможет, а ступени у бинарной проверки
  означают, что компилятор перепутал тип. Единица — необязательная подпись
  порога. Фраза допускается у любого типа: из неё строится заголовок карточки.
*/
function validCheckMeasurement(check: FitContractCheck): boolean {
  const measurement = fitContractMeasurementOf(check);
  if (!FIT_CONTRACT_MEASUREMENTS.includes(measurement)) return false;
  if (measurement === "scale") {
    if (!validBands(check.bands)) return false;
  } else if (check.bands !== undefined) return false;
  if (check.unit !== undefined && !validUnit(check.unit)) return false;
  return check.phrase === undefined || validPhrase(check.phrase);
}

export function validFitContractDraft(value: FitContractDraft): boolean {
  if (!value || !Array.isArray(value.checks) || !Array.isArray(value.notes)
    || !value.params || typeof value.params !== "object" || Array.isArray(value.params)) return false;
  const slugs = new Set<string>();
  if (value.checks.length < 1 || value.checks.length > 12 || value.notes.length > 6) return false;
  for (const check of value.checks) {
    if (!isFitContractSlug(check.slug)
      || slugs.has(check.slug)
      || !FIT_CONTRACT_CHECK_KINDS.includes(check.kind)
      || check.label.length < 1
      || check.label.length > 40
      || /[\r\n|]/u.test(check.label)
      || check.criterion.length < 1
      || check.criterion.length > 500
      || /[\r\n]/u.test(check.criterion)
      || !validCheckMeasurement(check)) return false;
    slugs.add(check.slug);
  }
  const params = Object.entries(value.params);
  return params.length <= 8
    && params.every(([name, entry]) => /^[a-z][a-z0-9_]{0,39}$/u.test(name) && entry.length >= 1 && entry.length <= 200)
    && value.notes.every((note) => note.length >= 1 && note.length <= 500);
}

export function validSessionFitContract(value: SessionFitContract): boolean {
  return Boolean(
    value
      && Number.isSafeInteger(value.contractRev)
      && value.contractRev > 0
      && typeof value.candidateProfileId === "string"
      && value.candidateProfileId.length > 0
      && value.candidateProfileId.length <= 512
      && /^sha256:[a-f0-9]{64}$/u.test(value.profileSha256)
      && validFitContractDraft({ checks: value.checks, params: value.params, notes: [] }),
  );
}

export function sanitizeFitContractStage1Detail(value: unknown): FitContractStage1Detail | undefined {
  if (!value || typeof value !== "object" || !Array.isArray((value as FitContractStage1Detail).checks)) return undefined;
  const input = value as { checks: unknown[]; odds?: unknown; why?: unknown };
  const checks = input.checks.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const check = candidate as Record<string, unknown>;
    if (!isFitContractSlug(String(check.slug))
      || !FIT_CONTRACT_CHECK_KINDS.includes(check.kind as FitContractCheckKind)
      || !FIT_CONTRACT_VERDICTS.includes(check.verdict as FitContractVerdict)) return [];
    /* Испорченное наблюдение отбрасывается молча: оно нужно только статистике,
       и терять из-за него вердикт, решающий маршрут, было бы неразменом. */
    const band = typeof check.band === "string" && check.band.trim() && check.band.length <= 40 ? check.band.trim() : undefined;
    const value = typeof check.value === "number" && Number.isFinite(check.value) ? check.value : undefined;
    const tag = typeof check.tag === "string" && check.tag.trim() && check.tag.length <= FIT_CONTRACT_MAX_TAG_LENGTH ? check.tag.trim() : undefined;
    return [{
      slug: String(check.slug) as FitContractSlug,
      kind: check.kind as FitContractCheckKind,
      verdict: check.verdict as FitContractVerdict,
      ...(band ? { band } : {}),
      ...(value === undefined ? {} : { value }),
      ...(tag ? { tag } : {}),
    }];
  });
  const odds = input.odds;
  const why = typeof input.why === "string" ? input.why.trim() : "";
  if (checks.length !== input.checks.length
    || checks.length < 1
    || checks.length > 12
    || new Set(checks.map((check) => check.slug)).size !== checks.length
    || (odds !== "HIGH" && odds !== "MID" && odds !== "LOW" && odds !== "UNKNOWN")
    || !why
    || why.length > 120) return undefined;
  return { checks, odds, why };
}

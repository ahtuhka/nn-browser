import {
  FIT_CONTRACT_CHECK_KINDS,
  FIT_CONTRACT_MEASUREMENTS,
  type FitContractCheck,
  type FitContractDraft,
  type FitContractMeasurement,
  isFitContractSlug,
  normalizeFitContractDecoration,
  validFitContractDraft,
} from "../../domain/fit-contract/FitContract";

export type FitContractParseResult =
  | { accepted: true; value: FitContractDraft; adjustments: string[] }
  | { accepted: false; reason: "fit_contract_malformed" | "fit_contract_invalid"; line?: number; detail: string };

export function parseFitContract(text: string): FitContractParseResult {
  const normalized = text.replace(/\r\n?/gu, "\n").replace(/^\s*```[^\n]*$/gmu, "");
  const starts = markerIndexes(normalized, "FIT_CONTRACT_START");
  const ends = markerIndexes(normalized, "FIT_CONTRACT_END");
  if (starts.length !== 1 || ends.length !== 1 || ends[0]! <= starts[0]!) {
    return malformed("expected_exactly_one_ordered_marker_pair");
  }
  if (normalized.slice(ends[0]! + "FIT_CONTRACT_END".length).trim()) {
    return malformed("text_after_end_marker");
  }

  const lines = normalized
    .slice(starts[0]! + "FIT_CONTRACT_START".length, ends[0]!)
    .split("\n")
    .map((text, index) => ({ text: text.trim(), line: index + 1 }))
    .filter(({ text }) => text.length > 0);
  const checks: FitContractCheck[] = [];
  const params: Record<string, string> = {};
  const notes: string[] = [];
  const adjustments: string[] = [];
  /*
    SCALE, UNIT и PHRASE — оформление для дашборда, а не само требование.
    Осиротевшая или повторная строка просто отбрасывается с пометкой: терять
    из-за подписи весь выстраданный контракт человек не должен.
  */
  const attachTo = (slug: string, line: number, apply: (check: FitContractCheck) => boolean): void => {
    const check = checks.find((candidate) => candidate.slug === slug);
    if (!check) adjustments.push(`строка ${line}: оформление для необъявленной проверки «${slug}» отброшено`);
    else if (!apply(check)) adjustments.push(`строка ${line}: повторное оформление проверки «${slug}» отброшено`);
  };

  for (const line of lines) {
    if (line.text.startsWith("CHECK:")) {
      const parsed = parseCheck(line.text.slice("CHECK:".length));
      if (!parsed) return malformed("invalid_check_shape", line.line);
      if (!validCheck(parsed) || checks.some((check) => check.slug === parsed.slug)) {
        return invalid("invalid_or_duplicate_check", line.line);
      }
      checks.push(parsed);
      continue;
    }
    if (line.text.startsWith("SCALE:")) {
      const parts = line.text.slice("SCALE:".length).split("|").map((part) => part.trim());
      const bands = parts.slice(1).filter(Boolean);
      attachTo(parts[0] ?? "", line.line, (check) => {
        if (check.bands) return false;
        check.bands = bands;
        return true;
      });
      continue;
    }
    if (line.text.startsWith("UNIT:")) {
      const parts = line.text.slice("UNIT:".length).split("|").map((part) => part.trim());
      attachTo(parts[0] ?? "", line.line, (check) => {
        if (parts.length !== 2 || !parts[1] || check.unit) return false;
        check.unit = parts[1];
        return true;
      });
      continue;
    }
    if (line.text.startsWith("PHRASE:")) {
      const separator = line.text.indexOf("|");
      const slug = separator > 0 ? line.text.slice("PHRASE:".length, separator).trim() : "";
      const phrase = separator > 0 ? line.text.slice(separator + 1).trim() : "";
      attachTo(slug, line.line, (check) => {
        if (!phrase || check.phrase) return false;
        check.phrase = phrase;
        return true;
      });
      continue;
    }
    if (line.text.startsWith("PARAM:")) {
      const raw = line.text.slice("PARAM:".length).trim();
      const separator = raw.indexOf("=");
      const name = raw.slice(0, separator).trim();
      const value = raw.slice(separator + 1).trim();
      if (separator <= 0 || !/^[a-z][a-z0-9_]{0,39}$/u.test(name) || !value || value.length > 200 || Object.hasOwn(params, name)) {
        return invalid("invalid_or_duplicate_param", line.line);
      }
      params[name] = value;
      continue;
    }
    if (line.text.startsWith("NOTE:")) {
      const note = line.text.slice("NOTE:".length).trim();
      if (!note || note.length > 500) return invalid("invalid_note", line.line);
      notes.push(note);
      continue;
    }
    return malformed("unknown_line_kind", line.line);
  }

  if (checks.length < 1 || checks.length > 12 || Object.keys(params).length > 8 || notes.length > 6) {
    return invalid("count_out_of_bounds");
  }
  /*
    Оформление приводится в порядок, а не отвергается: шкала без внятных
    ступеней становится обычной проверкой, негодная фраза убирается, само
    требование остаётся. Доменная проверка в конце — страховка на случай,
    если после этого всё равно что-то не сходится.
  */
  const decoration = normalizeFitContractDecoration(checks);
  const draft: FitContractDraft = { checks: decoration.checks, params, notes };
  if (!validFitContractDraft(draft)) return invalid("invalid_measurement_shape");
  return {
    accepted: true,
    value: draft,
    adjustments: [...adjustments, ...decoration.adjustments.map((item) => `${item.slug}: ${item.reason}`)],
  };
}

/*
  Строка CHECK бывает двух длин: с измерением (пять полей) и без него (четыре,
  как её писал компилятор до типизации). Определяем по третьему полю: если это
  известное измерение — формат новый.
*/
function parseCheck(value: string): FitContractCheck | undefined {
  const separators: number[] = [];
  for (let index = 0; index < value.length && separators.length < 4; index += 1) {
    if (value[index] === "|") separators.push(index);
  }
  if (separators.length < 3) return undefined;
  const [first, second, third, fourth] = separators;
  /* Критерий может содержать `|`, поэтому разделителей бывает больше, чем
     полей: лишние принадлежат критерию и на разбор формата не влияют. */
  const third_field = value.slice(second + 1, third).trim();
  const typed = separators.length === 4 && FIT_CONTRACT_MEASUREMENTS.includes(third_field as FitContractMeasurement);
  return {
    slug: value.slice(0, first).trim() as FitContractCheck["slug"],
    kind: value.slice(first + 1, second).trim() as FitContractCheck["kind"],
    ...(typed ? { measurement: third_field as FitContractMeasurement } : {}),
    label: typed ? value.slice(third + 1, fourth).trim() : third_field,
    criterion: typed ? value.slice(fourth! + 1).trim() : value.slice(third + 1).trim(),
  };
}

function validCheck(check: FitContractCheck): boolean {
  return isFitContractSlug(check.slug)
    && FIT_CONTRACT_CHECK_KINDS.includes(check.kind)
    && check.label.length >= 1
    && check.label.length <= 40
    && !/[\r\n|]/u.test(check.label)
    && check.criterion.length >= 1
    && check.criterion.length <= 500
    && !/[\r\n]/u.test(check.criterion);
}

function markerIndexes(text: string, marker: string): number[] {
  return [...text.matchAll(new RegExp(`(?<![A-Z0-9_])${marker}(?![A-Z0-9_])`, "gu"))]
    .map((match) => match.index ?? -1);
}

function malformed(detail: string, line?: number): FitContractParseResult {
  return { accepted: false, reason: "fit_contract_malformed", ...(line ? { line } : {}), detail };
}

function invalid(detail: string, line?: number): FitContractParseResult {
  return { accepted: false, reason: "fit_contract_invalid", ...(line ? { line } : {}), detail };
}

import { describe, expect, it } from "vitest";
import * as collectMode from "../../../interface/external-surfaces/start-modal-for-collect/startModalForCollectModel";
import * as processMode from "../../../interface/external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel";
import * as respondMode from "../../../interface/external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel";

describe("shared start-modal model", () => {
  it("keeps common state transitions identical across AI modes", () => {
    let processState = processMode.createInitialState({
      candidateProfile: { searchStrategy: "Ищу удалённую работу" },
      savedFilterSettings: { unwantedKeywordRules: ["casino*"] },
    });
    let respondState = respondMode.createInitialState({
      candidateProfile: { searchStrategy: "Ищу удалённую работу" },
      savedFilterSettings: { unwantedKeywordRules: ["casino*"] },
    });

    processState = processMode.startModalReducer(processState, { type: "set_keyword_draft", value: "microloan*" });
    respondState = respondMode.startModalReducer(respondState, { type: "set_keyword_draft", value: "microloan*" });
    processState = processMode.startModalReducer(processState, { type: "add_keyword_rule" });
    respondState = respondMode.startModalReducer(respondState, { type: "add_keyword_rule" });
    processState = processMode.startModalReducer(processState, { type: "go", delta: 1 });
    respondState = respondMode.startModalReducer(respondState, { type: "go", delta: 1 });

    expect(commonProjection(processState)).toEqual(commonProjection(respondState));
  });

  it("keeps mode policy separate while sharing resume transitions", () => {
    const resumes = [
      { id: "resume_1", title: "Основное" },
      { id: "resume_2", title: "Английское" },
      { id: "resume_3", title: "Запасное" },
    ];
    const processState = processMode.startModalReducer(processMode.createInitialState(), { type: "resume_scan_success", result: resumes });
    let respondState = respondMode.startModalReducer(respondMode.createInitialState({ dailyResponseLimit: 999 }), { type: "resume_scan_success", result: resumes });
    respondState = respondMode.startModalReducer(respondState, { type: "set_test_policy", value: "answer_supported_tests" });

    expect(processState.resumePolicy).toMatchObject({ resumeUsageMode: "semantic_best_fit", semanticDefaultResumeId: "resume_1" });
    expect(respondState.resumePolicy).toMatchObject({ resumeUsageMode: "ab_test_rotation", semanticDefaultResumeId: null });
    expect(respondState.dailyResponseLimit).toBe(respondMode.DAILY_RESPONSE_LIMIT_MAX);
    expect(respondState.nativeTestAutomationMode).toBe("answer_supported_tests");
  });

  it("keeps the common selectors and navigation copy identical", () => {
    const candidateProfile = {
      searchStrategy: "Удалённая продуктовая команда",
      marketOffer: "TypeScript и Electron",
      desiredPrice: "300 000 ₽",
      stopFactors: "Офис пять дней",
      contacts: "candidate@example.test",
      coverLetterStylePreferences: "  Коротко и по делу  ",
    };
    const processState = processMode.createInitialState({ candidateProfile });
    const respondState = respondMode.createInitialState({ candidateProfile });

    expect(processMode.selectCandidateProfile(processState)).toEqual(respondMode.selectCandidateProfile(respondState));
    expect(processMode.selectCandidateProfile(processState).coverLetterStylePreferences).toBe("Коротко и по делу");
    expect(processMode.selectProfileCompletion(processState)).toEqual({ completed: 5, total: 5, percent: 100 });
    expect(processMode.selectProfileCompletion(processState)).toEqual(respondMode.selectProfileCompletion(respondState));
    expect(processMode.selectNextLabel({ ...processState, stepIndex: processMode.steps.findIndex((step) => step.id === "boundaries") })).toBe("К выбору резюме");
    expect(respondMode.selectNextLabel({ ...respondState, stepIndex: respondMode.steps.findIndex((step) => step.id === "boundaries") })).toBe("К выбору резюме");
    expect(processMode.steps.map((step) => step.id)).not.toContain("contract");
    expect(processMode.steps.slice(0, 3).map((step) => step.id)).toEqual(["ai_consent", "deepseek_accounts", "profile"]);
  });

  it("names the final action by what the run will actually do", () => {
    const atFinal = <TState extends { stepIndex: number }>(state: TState, steps: ReadonlyArray<{ id: string }>) => ({
      ...state,
      stepIndex: steps.findIndex((step) => step.id === "final"),
    });

    expect(collectMode.selectNextLabel(atFinal(collectMode.createInitialState(), collectMode.steps))).toBe("Собрать вакансии");
    expect(processMode.selectNextLabel(atFinal(processMode.createInitialState(), processMode.steps))).toBe("Начать подбор");
    expect(respondMode.selectNextLabel(atFinal(respondMode.createInitialState(), respondMode.steps))).toBe("Начать автоотклики");
  });

  it("starts a first run with one resume, good-only responses and a small daily limit", () => {
    const resumes = [
      { id: "resume_1", title: "Основное" },
      { id: "resume_2", title: "Английское" },
    ];
    const safeState = respondMode.startModalReducer(
      respondMode.createInitialState({ dailyResponseLimit: 10, defaultMultiResumePolicyMode: "single_selected_resume", routeResponsePolicy: "respond_good_only" }),
      { type: "resume_scan_success", result: resumes },
    );

    expect(safeState.dailyResponseLimit).toBe(10);
    expect(safeState.routeResponsePolicy).toBe("respond_good_only");
    expect(safeState.resumePolicy).toMatchObject({ resumeUsageMode: "single_selected_resume", selectedResumeIds: ["resume_1"] });
    expect(respondMode.selectResumePolicyValid(safeState)).toBe(true);
  });

  it("keeps mode-specific final summaries while sharing their common paragraphs", () => {
    const resumes = [
      { id: "resume_1", title: "Основное" },
      { id: "resume_2", title: "Английское" },
    ];
    const candidateProfile = {
      searchStrategy: "Удалённая продуктовая команда",
      marketOffer: "TypeScript и Electron",
      desiredPrice: "300 000 ₽",
      stopFactors: "Офис пять дней",
      contacts: "candidate@example.test",
    };
    const processState = processMode.startModalReducer(processMode.createInitialState({ candidateProfile }), { type: "resume_scan_success", result: resumes });
    const respondState = respondMode.startModalReducer(respondMode.createInitialState({ candidateProfile }), { type: "resume_scan_success", result: resumes });
    const processSnapshot = { ...processMode.selectStartSessionSnapshot(processState), deepSeekSpaceIds: ["space_1"] };
    const respondSnapshot = { ...respondMode.selectStartSessionSnapshot(respondState), deepSeekSpaceIds: ["space_1"] };
    const processSummary = processMode.finalSummaryParagraphs(processSnapshot, resumes, { space_1: "Рабочий" });
    const respondSummary = respondMode.finalSummaryParagraphs(respondSnapshot, resumes, { space_1: "Рабочий" });

    expect(processSummary.slice(0, 5)).toEqual(respondSummary.slice(0, 5));
    expect(processSummary).toEqual([
      { label: "Источник", text: "источник вакансий еще не выбран." },
      { label: "DeepSeek", text: "Рабочий" },
      { label: "Компании", text: "не фильтруем работодателей, рассматриваем все компании." },
      { label: "Слова", text: "не фильтруем слова в тексте вакансии." },
      { label: "Профиль", text: "вы описали свою ситуацию, предложение, цену, стоп-факторы и контакты. Отдельных пожеланий к стилю письма нет." },
      { label: "Дубликаты", text: "если одна вакансия встретится в нескольких местах, берем одного представителя и не плодим повторные письма." },
      { label: "Письма", text: "готовим письма для хороших и средних вакансий." },
      { label: "Расписание", text: "работаем каждый день с 08:00 до 19:00." },
      { label: "Скорость", text: "обычный последовательный режим." },
      { label: "Резюме", text: "ИИ выбирает резюме по смыслу для письма. Главное резюме: Основное. Правило замены: можно заменить, если иначе никак." },
      { text: "NN оценит вакансии и подготовит письма. Отклики не отправляются — вы отправите их сами.", final: true },
    ]);
    expect(respondSummary.slice(5)).toEqual([
      { label: "Дубликаты", text: "если одна вакансия встретится в нескольких местах, берем один представитель и не плодим повторные отклики." },
      { label: "Отклики", text: "автоматически откликаемся на хорошие и средние вакансии." },
      { label: "Тесты", text: "не проходим тесты автоматически, такие вакансии остаются в «Нужно внимание»." },
      { label: "Скорость", text: "обычный последовательный режим." },
      { label: "Лимит", text: "50 в сутки - нормально, баланс безопасности и количества. Работаем каждый день с 08:00 до 19:00." },
      { label: "Резюме", text: "чередуем выбранные резюме: Основное, Английское." },
      { text: "NN начнет отправлять настоящие отклики: до 50 в сутки, с 08:00 до 19:00, на подходящие и возможные вакансии.", final: true },
    ]);
  });
});

function commonProjection(state: processMode.StartModalState | respondMode.StartModalState) {
  return {
    aiConsentAccepted: state.aiConsentAccepted,
    finalAccepted: state.finalAccepted,
    keywordDraft: state.keywordDraft,
    keywordDraftError: state.keywordDraftError,
    profileDraft: state.profileDraft,
    sourceChoiceMode: state.sourceChoiceMode,
    stepIndex: state.stepIndex,
    unwantedKeywordRules: state.unwantedKeywordRules,
  };
}

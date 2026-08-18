import { AiStartModal, type AiStartModalExternalProps, type AiStartModalModel } from "../start-modal-shared/AiStartModal"
import "./start-modal-for-collect-plus-process-plus-respond.css"
import { AppleTimePicker } from "../start-modal-shared/AppleTimePicker"
import { NativeSelect, RangeSlider } from "../start-modal-shared/startModalUi"
import {
  DAILY_RESPONSE_LIMIT_MAX,
  DAILY_RESPONSE_LIMIT_MIN,
  DUPLICATE_POLICY_OPTIONS,
  ROUTE_POLICY_OPTIONS,
  SOURCE_IMPORT_MESSAGES,
  TEST_POLICY_OPTIONS,
  createInitialState,
  dailyLimitTempoLabel,
  finalSummaryParagraphs,
  selectCanGoNext,
  selectCandidateProfile,
  selectNextLabel,
  selectProfileCompletion,
  selectStartSessionSnapshot,
  startModalReducer,
  steps,
  type NativeTestAutomationPolicyMode,
  type ResumePolicyMode,
  type RouteResponsePolicy,
  type StartModalAction,
  type StartModalInitialDraft,
  type StartModalState,
  type StartSessionSnapshot,
} from "./startModalForCollectPlusProcessPlusRespondModel"

type ModeAction = Extract<StartModalAction, { type: "set_daily_limit" | "set_duplicate_policy" | "set_route_policy" | "set_test_policy" }>

export type StartModalForCollectPlusProcessPlusRespondProps = AiStartModalExternalProps<StartModalInitialDraft, StartSessionSnapshot>

const model: AiStartModalModel<ResumePolicyMode, StartModalState, ModeAction, StartModalInitialDraft, StartSessionSnapshot, StartModalState["duplicateResponsePolicy"]> = {
  acceptFinalSnapshot: (snapshot) => ({ ...snapshot, finalSelectedSettingsPreviewAccepted: true }),
  consentCopy: {
    confirmationNote: "Без этого подтверждения режим автоматического анализа и отклика не запустится.",
    deepSeekDescription: "NN обрабатывает текст вакансий и данные профиля через DeepSeek, чтобы анализировать пригодность и готовить сопроводительные письма.",
    modeTitle: "Для режима «Сбор + анализ + отклик» NN должен работать с двумя внешними сервисами.",
    vacancySiteDescription: "NN смотрит вакансии и резюме, затем отправляет отклики в выбранном вами режиме.",
  },
  createInitialState,
  description: "Пошаговая настройка запуска NN в режиме сбор, анализ и отклик.",
  duplicateSettings: {
    companyDescription: "Компании, на вакансии которых вы точно не хотите откликаться: текущий работодатель, неприятные бренды или компании с определенным словом в названии.",
    description: "Бывают повторы одной вакансии в разных городах. Живой человек не пишет уникально для каждого повтора - он откликается только на один или шлет на все дубликаты одинаковое письмо.",
    getValue: (state) => state.duplicateResponsePolicy,
    lead: "Здесь настраивается, какие вакансии попадут в работу. NN отсечет запрещенные компании и слова, а повторы обработает по выбранному правилу.",
    options: DUPLICATE_POLICY_OPTIONS,
    setValue: (value) => ({ type: "set_duplicate_policy", value }),
  },
  finalSummaryParagraphs,
  reducer: startModalReducer,
  renderBoundaries: (state, dispatch) => (
    <div className="smp-step smp-step-wide">
      <section className="smp-boundary-grid">
        <div className="smp-boundary-cell">
          <h3>Качество вакансий</h3>
          <p>ИИ ранжирует вакансии на хорошие, средние и плохие. Выберите режим автоотклика:</p>
          <ul>
            <li><strong>Только хорошие:</strong> Откликаемся очень мало, но каждый раз точно в цель.</li>
            <li><strong>Хорошие + средние:</strong> Откликаемся много, но будут варианты с компромиссами.</li>
          </ul>
          <NativeSelect<RouteResponsePolicy> label="Качество вакансий" onChange={(value) => dispatch({ type: "set_route_policy", value })} options={ROUTE_POLICY_OPTIONS} value={state.routeResponsePolicy} />
        </div>
        <div className="smp-boundary-cell">
          <h3>Тесты в вакансиях</h3>
          <p>Иногда работодатели добавляют вопросы или тесты. Выберите действие:</p>
          <ul>
            <li><strong>Проходить тесты автоматически</strong> - быстро, но ИИ может ответить не так, как ответили бы вы.</li>
            <li><strong>Не проходить тесты,</strong> а откладывать вакансию в очередь мне на контроль.</li>
          </ul>
          <p>Если ответ не найти в вашем профиле, ИИ оставит вакансию в «Нужно внимание».</p>
          <NativeSelect<NativeTestAutomationPolicyMode> label="Тесты в вакансиях" onChange={(value) => dispatch({ type: "set_test_policy", value })} options={TEST_POLICY_OPTIONS} value={state.nativeTestAutomationMode} />
        </div>
        <div className="smp-boundary-cell">
          <h3>Лимит</h3>
          <p>Безопасный лимит - до 50 откликов в сутки. При 50-100 откликах мы рискуем, а если слать больше 100 - нарываемся на проблемы. Больше 200 не пропустит сама платформа.</p>
          <RangeSlider aria-label="Лимит откликов в сутки" max={DAILY_RESPONSE_LIMIT_MAX} min={DAILY_RESPONSE_LIMIT_MIN} onChange={(value) => dispatch({ type: "set_daily_limit", value })} value={state.dailyResponseLimit} />
          <div className="smp-range-legend"><span>{DAILY_RESPONSE_LIMIT_MIN}</span><span>{DAILY_RESPONSE_LIMIT_MAX}</span></div>
          <p className="smp-limit-caption">{state.dailyResponseLimit} откликов в сутки - {dailyLimitTempoLabel(state.dailyResponseLimit)}</p>
        </div>
        <div className="smp-boundary-cell">
          <h3>Расписание</h3>
          <p>С сайтом вакансий можно работать круглосуточно, но паузы между вакансиями снижают нагрузку. Если сайт покажет капчу, NN остановится и попросит ваше действие. DeepSeek лучше не мучить режимом 24/7 и делать перерывы.</p>
          <div className="smp-time-range">
            <span>С</span>
            <AppleTimePicker ariaLabel="Начало работы" onChange={(value) => dispatch({ type: "set_schedule_start", value })} value={state.scheduleWindowStartLocalTime} />
            <span>ДО</span>
            <AppleTimePicker ariaLabel="Конец работы" onChange={(value) => dispatch({ type: "set_schedule_end", value })} value={state.scheduleWindowEndLocalTime} />
          </div>
        </div>
      </section>
    </div>
  ),
  resumeCopy: {
    allowAbTest: true,
    emptyHint: "После сканирования NN либо выберет единственное резюме, либо покажет политику выбора.",
    singleResumeSuffix: "",
  },
  selectCanGoNext,
  selectCandidateProfile,
  selectNextLabel,
  selectProfileCompletion,
  sourceMessages: SOURCE_IMPORT_MESSAGES,
  steps,
  withDeepSeekSpaceIds: (state, deepSeekSpaceIds, turboModeEnabled, fitContract) => ({ ...selectStartSessionSnapshot(state), deepSeekSpaceIds, turboModeEnabled, fitContract }),
}

export function StartModalForCollectPlusProcessPlusRespond(props: StartModalForCollectPlusProcessPlusRespondProps) {
  return <AiStartModal model={model} {...props} />
}

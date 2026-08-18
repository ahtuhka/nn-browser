import { AiStartModal, type AiStartModalExternalProps, type AiStartModalModel } from "../start-modal-shared/AiStartModal"
import { AppleTimePicker } from "../start-modal-shared/AppleTimePicker"
import { NativeSelect } from "../start-modal-shared/startModalUi"
import {
  DUPLICATE_POLICY_OPTIONS,
  ROUTE_POLICY_OPTIONS,
  SOURCE_IMPORT_MESSAGES,
  createInitialState,
  finalSummaryParagraphs,
  selectCanGoNext,
  selectCandidateProfile,
  selectNextLabel,
  selectProfileCompletion,
  selectStartSessionSnapshot,
  startModalReducer,
  steps,
  type ResumePolicyMode,
  type RouteProcessingPolicy,
  type StartModalAction,
  type StartModalInitialDraft,
  type StartModalState,
  type StartSessionSnapshot,
} from "./startModalForCollectPlusProcessModel"

type ModeAction = Extract<StartModalAction, { type: "set_duplicate_policy" | "set_route_policy" }>

export type StartModalForCollectPlusProcessProps = AiStartModalExternalProps<StartModalInitialDraft, StartSessionSnapshot>

const model: AiStartModalModel<ResumePolicyMode, StartModalState, ModeAction, StartModalInitialDraft, StartSessionSnapshot, StartModalState["duplicateProcessingPolicy"]> = {
  acceptFinalSnapshot: (snapshot) => ({ ...snapshot, finalSelectedSettingsPreviewAccepted: true }),
  consentCopy: {
    confirmationNote: "Без этого подтверждения режим автоматического анализа и подготовки писем не запустится.",
    deepSeekDescription: "NN обрабатывает текст вакансий, данные профиля и выбранный контекст резюме через DeepSeek, чтобы анализировать пригодность и готовить письма.",
    modeTitle: "Для режима «Сбор + анализ» NN должен работать с двумя внешними сервисами.",
    vacancySiteDescription: "NN смотрит вакансии и резюме, чтобы собрать очередь и выбрать подходящий контекст для писем.",
  },
  createInitialState,
  description: "Пошаговая настройка запуска NN в режиме сбор и анализ.",
  duplicateSettings: {
    companyDescription: "Компании, вакансии которых вы точно не хотите включать в анализ и подготовку писем: текущий работодатель, неприятные бренды или компании с определенным словом в названии.",
    description: "Бывают повторы одной вакансии в разных городах. Живой человек не пишет уникально для каждого повтора: он готовит один текст для одного представителя или использует общий текст для всех повторов.",
    getValue: (state) => state.duplicateProcessingPolicy,
    lead: "Здесь настраивается, какие вакансии попадут в работу. NN отсечет запрещенные компании и слова, а повторы обработает по выбранному правилу.",
    options: DUPLICATE_POLICY_OPTIONS,
    setValue: (value) => ({ type: "set_duplicate_policy", value }),
  },
  finalSummaryParagraphs,
  reducer: startModalReducer,
  renderBoundaries: (state, dispatch) => (
    <div className="smp-step smp-step-wide">
      <section className="smp-boundary-grid smp-boundary-grid-single">
        <div className="smp-boundary-cell">
          <h3>Для каких вакансий готовим письма</h3>
          <p>ИИ ранжирует вакансии на хорошие, средние и плохие. Здесь выбирается, для каких вакансий готовить и проверять письмо, сохраняя готовый текст.</p>
          <ul>
            <li><strong>Только хорошие:</strong> сохраняем письма только там, где совпадение выглядит уверенным.</li>
            <li><strong>Хорошие + средние:</strong> сохраняем больше писем, включая варианты с разумными компромиссами.</li>
          </ul>
          <NativeSelect<RouteProcessingPolicy> label="Правило подготовки писем" onChange={(value) => dispatch({ type: "set_route_policy", value })} options={ROUTE_POLICY_OPTIONS} value={state.routeProcessingPolicy} />
        </div>
        <div className="smp-boundary-cell">
          <h3>Расписание</h3>
          <p>В этом режиме NN не отправляет отклики, но все равно работает с сайтом вакансий и DeepSeek. Расписание задает окно, в которое можно собирать вакансии, анализировать их и сохранять готовые письма.</p>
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
    allowAbTest: false,
    emptyHint: "После сканирования NN либо возьмет единственное резюме как контекст для писем, либо покажет политику выбора.",
    singleResumeSuffix: ". Оно станет контекстом для подготовки писем.",
  },
  selectCanGoNext,
  selectCandidateProfile,
  selectNextLabel,
  selectProfileCompletion,
  sourceMessages: SOURCE_IMPORT_MESSAGES,
  steps,
  withDeepSeekSpaceIds: (state, deepSeekSpaceIds, turboModeEnabled, fitContract) => ({ ...selectStartSessionSnapshot(state), deepSeekSpaceIds, turboModeEnabled, fitContract }),
}

export function StartModalForCollectPlusProcess(props: StartModalForCollectPlusProcessProps) {
  return <AiStartModal model={model} {...props} />
}

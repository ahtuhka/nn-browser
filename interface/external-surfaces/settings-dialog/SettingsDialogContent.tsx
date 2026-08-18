import { Check, Moon, Plus, Sun, X } from "lucide-react"
import { type ReactNode, useId, useMemo, useRef, useState } from "react"

import { ProductSwitch } from "../../src/shared-ui/product-primitives"
import { Alert } from "./ui/alert"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { FieldDescription, FieldError, FieldLabel } from "./ui/field"
import { Input } from "./ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/input-group"
import { ScrollArea } from "./ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs"
import { Textarea } from "./ui/textarea"
import { cn } from "./ui/utils"
import {
  DAILY_RESPONSE_LIMIT_MAX,
  DAILY_RESPONSE_LIMIT_MIN,
  ROUTE_POLICY_OPTIONS,
  TEST_POLICY_OPTIONS,
  appendUnique,
  booleanPreviewTokens,
  buildKeywordRule,
  employerIdFrom,
  formatTime,
  normalizeEmployerNameToken,
  normalizeOperator,
  pad2,
  parseTime,
  profileFields,
  removeNormalized,
  validateEmployerRules,
  wrapIndex,
  type EmployerFilterRules,
} from "../start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"
import { ResultsTableView, type ResultRow, type ResultsTableState } from "./results-table/ResultsTable"

import {
  clampInt,
  createDefaultSettingsDialogState,
  settingsTabs,
  type GeneralSettings,
  type SettingsDialogAction,
  type SettingsDialogState,
  type SettingsTab,
  type ThemeMode,
} from "./settingsDialogModel"
import "./settings-dialog.css"
import { FitContractManager } from "../start-modal-shared/FitContractManager"

type SettingsActionHandler = (action: SettingsDialogAction, state: SettingsDialogState) => void
type PatchSettings = (producer: (state: SettingsDialogState) => SettingsDialogState) => void

export type SettingsResultsTableProjection = {
  errorMessage?: string
  headers: string[]
  reloadToken?: string | number
  rows: ResultRow[]
  sessionId?: string | null
  state: ResultsTableState
  title?: string
}

export type LocalProductDataDeleteScope = "settings" | "session_artifacts" | "all_local_product_data"

export type SettingsWorkspaceProjection = {
  accessStatus?: "available" | "permission_lost"
  folder?: { name?: string; pathLabel?: string } | null
  onboarded?: boolean
}

export type SettingsDialogContentProps = {
  activeTab?: SettingsTab
  className?: string
  defaultTab?: SettingsTab
  forcedTheme?: "light" | "dark"
  onAction?: SettingsActionHandler
  onActiveTabChange?: (tab: SettingsTab) => void
  onAddUnwantedEmployerRule?: (rule: string) => void
  onAddUnwantedKeywordRule?: (rule: string) => void
  onChange?: (state: SettingsDialogState) => void
  onDeleteLocalProductData?: (scope: LocalProductDataDeleteScope) => void
  onExportDiagnostics?: () => void
  onReconnectWorkspace?: () => void
  onTestNotificationSound?: () => void
  resultsTable?: SettingsResultsTableProjection
  scrollable?: boolean
  sessionLocked?: boolean
  value?: SettingsDialogState
  visibleTabs?: readonly SettingsTab[]
  workspace?: SettingsWorkspaceProjection
}

/* ALLOWED_LOCAL_ASSET_FETCH removed from production Results surface.
const settingsResultsWorkbookSourceRemoved = {
  kind: "url",
  url: "/data/NN_results_from_hh_fixtures_2026-05-29.xlsx",
  label: "Последняя сессия",
}
*/

export function SettingsDialogContent({
  activeTab,
  className,
  defaultTab = "profile",
  forcedTheme,
  onActiveTabChange,
  onAddUnwantedEmployerRule,
  onAddUnwantedKeywordRule,
  onChange,
  onDeleteLocalProductData,
  onExportDiagnostics,
  onReconnectWorkspace,
  onTestNotificationSound,
  resultsTable,
  scrollable = false,
  sessionLocked = false,
  value,
  visibleTabs,
  workspace,
}: SettingsDialogContentProps) {
  const [innerTab, setInnerTab] = useState<SettingsTab>(defaultTab)
  const [innerState, setInnerState] = useState(() => value ?? createDefaultSettingsDialogState())
  const state = value ?? innerState
  const renderedTabs = visibleTabs ? settingsTabs.filter((tab) => visibleTabs.includes(tab.id)) : settingsTabs
  const requestedTab = activeTab ?? innerTab
  const currentTab = renderedTabs.some((tab) => tab.id === requestedTab) ? requestedTab : renderedTabs[0]?.id ?? requestedTab

  function setTab(tab: SettingsTab) {
    if (activeTab === undefined) setInnerTab(tab)
    onActiveTabChange?.(tab)
  }

  function patch(producer: (state: SettingsDialogState) => SettingsDialogState) {
    const nextState = producer(state)
    if (value === undefined) setInnerState(nextState)
    onChange?.(nextState)
  }

  const body = (
    <div className={cn("grid min-w-0 gap-4 pr-3 pb-3")}>
      {sessionLocked ? (
        <Alert className="settings-dialog-session-alert">
          Запущенная сессия уже использует эти настройки. Для изменений перезапустите её.
        </Alert>
      ) : null}

      <TabsContent value="profile">
        <ProfileTab disabled={sessionLocked} patch={patch} state={state} />
      </TabsContent>
      <TabsContent value="filters">
        <FiltersTab disabled={sessionLocked} patch={patch} state={state} />
      </TabsContent>
      <TabsContent value="work_mode">
        <WorkModeTab disabled={sessionLocked} patch={patch} state={state} />
      </TabsContent>
      <TabsContent value="results">
        <ResultsTab
          onAddUnwantedEmployerRule={onAddUnwantedEmployerRule}
          onAddUnwantedKeywordRule={onAddUnwantedKeywordRule}
          onDeleteLocalProductData={onDeleteLocalProductData}
          onExportDiagnostics={onExportDiagnostics}
          onReconnectWorkspace={onReconnectWorkspace}
          resultsTable={resultsTable}
          workspace={workspace}
        />
      </TabsContent>
      <TabsContent value="general_settings">
        {/* Данные и хранение переехали сюда вместе с уходом таблицы результатов
            в журнал: это тоже настройка, а не результат работы. */}
        <div className="grid gap-4">
          <GeneralSettingsTab onTestNotificationSound={onTestNotificationSound} patch={patch} state={state} />
          <DataStorageSection
            onDeleteLocalProductData={onDeleteLocalProductData}
            onExportDiagnostics={onExportDiagnostics}
            onReconnectWorkspace={onReconnectWorkspace}
            workspace={workspace}
          />
        </div>
      </TabsContent>
    </div>
  )

  return (
    <Tabs
      value={currentTab}
      onValueChange={(value) => setTab(value as SettingsTab)}
      className={cn("start-modal settings-dialog-root grid h-full min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden", className)}
      data-theme={forcedTheme ?? (state.general.themeMode === "system" ? undefined : state.general.themeMode)}
      data-testid="settings-dialog"
    >
      <TabsList className="settings-dialog-tabs-list grid h-auto w-[calc(100%-36px)] gap-1" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(118px, 100%), 1fr))" }}>
        {renderedTabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className="settings-dialog-tabs-trigger min-h-9 px-2 text-center">
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>

      {scrollable ? <ScrollArea className="min-h-0 overflow-x-hidden">{body}</ScrollArea> : body}
    </Tabs>
  )
}

function ProfileTab({ disabled, patch, state }: { disabled: boolean; patch: PatchSettings; state: SettingsDialogState }) {
  const profileIdPrefix = useId()

  function setProfileField(key: keyof SettingsDialogState["candidateProfile"], value: string) {
    patch((state) => ({
      ...state,
      candidateProfile: {
        ...state.candidateProfile,
        [key]: key === "coverLetterStylePreferences" && !value.trim() ? null : value,
      },
    }))
  }

  return (
    <Section title="Профиль">
      <div className="grid gap-5">
        {profileFields.map((field, index) => (
          <section className="grid gap-2" key={field.key}>
            <FieldLabel className="grid gap-2" htmlFor={`${profileIdPrefix}-${field.key}`}>
              <span className="flex items-center gap-2">
                <span className="grid h-6 w-8 place-items-center rounded-md bg-muted text-xs font-bold text-muted-foreground">{pad2(index + 1)}</span>
                <strong>{field.title}</strong>
              </span>
              <span className="whitespace-pre-line text-sm font-normal leading-6 text-muted-foreground">{field.description}</span>
            </FieldLabel>
            <Textarea
              id={`${profileIdPrefix}-${field.key}`}
              value={state.candidateProfile[field.key] ?? ""}
              onChange={(event) => setProfileField(field.key, event.target.value)}
              className="min-h-16"
              rows={field.key === "coverLetterStylePreferences" ? 3 : 4}
            />
          </section>
        ))}
        <div className="settings-fit-contract">
          <strong>Проверки вакансий</strong>
          <span>Что для вас обязательно, а где возможен компромисс.</span>
          <FitContractManager candidateProfile={state.candidateProfile} disabled={disabled} label="Настроить проверки" />
        </div>
      </div>
    </Section>
  )
}

function FiltersTab({ disabled, patch, state }: { disabled: boolean; patch: PatchSettings; state: SettingsDialogState }) {
  const booleanQueryId = useId()
  const [nameDraft, setNameDraft] = useState("")
  const [employerDraft, setEmployerDraft] = useState("")
  const [employerError, setEmployerError] = useState("")
  const [keywordDraft, setKeywordDraft] = useState("")
  const [keywordError, setKeywordError] = useState("")
  const rules = state.savedFilterSettings.unwantedEmployerRules
  const ruleErrors = validateEmployerRules(rules)

  function setEmployerRules(nextRules: EmployerFilterRules) {
    patch((state) => ({
      ...state,
      savedFilterSettings: { ...state.savedFilterSettings, unwantedEmployerRules: nextRules },
    }))
  }

  function addNameRule() {
    const value = normalizeEmployerNameToken(nameDraft)
    if (!value) return
    setEmployerRules({ ...rules, employerNameTokenRules: appendUnique(rules.employerNameTokenRules, value) })
    setNameDraft("")
  }

  function addEmployerIdRule() {
    const id = employerIdFrom(employerDraft)
    if (!id) {
      setEmployerError("Нужен ID работодателя или ссылка.")
      return
    }
    setEmployerRules({ ...rules, employerIdRules: appendUnique(rules.employerIdRules, id) })
    setEmployerDraft("")
    setEmployerError("")
  }

  function addKeywordRule() {
    const result = buildKeywordRule(keywordDraft)
    if (result.error) {
      setKeywordError(result.error)
      return
    }
    if (!result.rule) return
    patch((state) => ({
      ...state,
      savedFilterSettings: {
        ...state.savedFilterSettings,
        unwantedKeywordRules: appendUnique(state.savedFilterSettings.unwantedKeywordRules, result.rule!),
      },
    }))
    setKeywordDraft("")
    setKeywordError("")
  }

  return (
    <div className="grid gap-12">
      <Section title="Нежелательные работодатели">
        <ControlRow title="Какие компании исключать" disabled={disabled}>
          <SelectField
            disabled={disabled}
            label="Режим нежелательных работодателей"
            value={rules.mode}
            onValueChange={(mode) => setEmployerRules({ ...rules, mode })}
            options={[
              { value: "all", label: "Никакие" },
              { value: "simple", label: "Несколько компаний" },
              { value: "advanced", label: "Сложное правило" },
            ]}
          />
        </ControlRow>

        {rules.mode === "all" ? <Badge variant="success" className="w-fit">Ничего не исключено</Badge> : null}

        {rules.mode === "simple" ? (
          <div className="settings-two-column-grid grid gap-3 md:grid-cols-2">
            <AddRule
              disabled={disabled}
              label="Ключевые слова"
              onAdd={addNameRule}
              onChange={setNameDraft}
              placeholder="например, Тинькофф"
              value={nameDraft}
            />
            <AddRule
              disabled={disabled}
              error={employerError}
              label="Ссылки на работодателей"
              onAdd={addEmployerIdRule}
              onChange={(value) => {
                setEmployerDraft(value)
                setEmployerError("")
              }}
              placeholder="например, 1234567"
              value={employerDraft}
            />
            <RuleBadges items={rules.employerNameTokenRules} onRemove={(item) => setEmployerRules({ ...rules, employerNameTokenRules: removeNormalized(rules.employerNameTokenRules, item) })} />
            <RuleBadges items={rules.employerIdRules.map((id) => `id:${id}`)} onRemove={(item) => setEmployerRules({ ...rules, employerIdRules: removeNormalized(rules.employerIdRules, item.replace(/^id:/, "")) })} />
          </div>
        ) : null}

        {rules.mode === "advanced" ? (
          <div className="grid gap-3">
            <FieldLabel htmlFor={booleanQueryId}>Сложное правило</FieldLabel>
            <Textarea
              disabled={disabled}
              id={booleanQueryId}
              value={rules.booleanQuery}
              onChange={(event) => setEmployerRules({ ...rules, booleanQuery: event.target.value })}
              placeholder='например, (банк OR *банк*) AND NOT "Тинькофф"'
              className="font-mono"
            />
            {ruleErrors.length ? <FieldError errors={ruleErrors.map((message) => ({ message }))} /> : null}
            <BooleanPreview query={rules.booleanQuery} />
          </div>
        ) : null}
      </Section>

      <Section title="Нежелательные слова и фразы">
        <AddRule
          disabled={disabled}
          error={keywordError}
          label="Слово или фраза"
          onAdd={addKeywordRule}
          onChange={(value) => {
            setKeywordDraft(value)
            setKeywordError("")
          }}
          placeholder="например, igaming"
          value={keywordDraft}
        />
        <p className="text-sm text-muted-foreground">Звёздочка найдёт слова с таким началом: микрозайм*.</p>
        <RuleBadges
          items={state.savedFilterSettings.unwantedKeywordRules}
          onRemove={(item) =>
            patch((state) => ({
              ...state,
              savedFilterSettings: {
                ...state.savedFilterSettings,
                unwantedKeywordRules: removeNormalized(state.savedFilterSettings.unwantedKeywordRules, item),
              },
            }))
          }
        />
      </Section>
    </div>
  )
}

function WorkModeTab({ disabled, patch, state }: { disabled: boolean; patch: PatchSettings; state: SettingsDialogState }) {
  const workMode = state.workMode

  function setWorkMode(patchValue: Partial<SettingsDialogState["workMode"]>) {
    patch((state) => ({ ...state, workMode: { ...state.workMode, ...patchValue } }))
  }

  return (
    <div className="grid gap-5">
      <Section title="Отклики">
        <div className={cn("settings-two-column-grid grid gap-3 md:grid-cols-2", disabled && "opacity-60")}>
          <ControlRow title="На какие вакансии откликаться" disabled={disabled}>
            <SelectField disabled={disabled} label="На какие вакансии откликаться" value={workMode.routeResponsePolicy} onValueChange={(routeResponsePolicy) => setWorkMode({ routeResponsePolicy })} options={ROUTE_POLICY_OPTIONS} />
          </ControlRow>
          <ControlRow title="Тесты при отклике" disabled={disabled}>
            <SelectField disabled={disabled} label="Тесты отклика" value={workMode.nativeTestAutomationPolicy.mode} onValueChange={(mode) => setWorkMode({ nativeTestAutomationPolicy: { mode } })} options={TEST_POLICY_OPTIONS} />
          </ControlRow>
          <ControlRow title="Откликов в сутки" disabled={disabled}>
            <Input
              aria-label="Лимит откликов в сутки"
              disabled={disabled}
              inputMode="numeric"
              max={DAILY_RESPONSE_LIMIT_MAX}
              min={DAILY_RESPONSE_LIMIT_MIN}
              onChange={(event) => setWorkMode({ dailyResponseLimit: clampInt(Number(event.currentTarget.value), DAILY_RESPONSE_LIMIT_MIN, DAILY_RESPONSE_LIMIT_MAX) })}
              type="number"
              value={workMode.dailyResponseLimit}
            />
          </ControlRow>
          <ControlRow title="Пауза между откликами, сек." disabled={disabled}>
            <Input
              aria-label="Пауза между откликами"
              disabled={disabled}
              inputMode="numeric"
              max={600}
              min={0}
              onChange={(event) => {
                const seconds = clampInt(Number(event.currentTarget.value), 0, 600)
                setWorkMode({ responsePacingPolicy: { delayRangeSeconds: { min: seconds, max: seconds } } })
              }}
              step={1}
              type="number"
              value={workMode.responsePacingPolicy.delayRangeSeconds.min}
            />
          </ControlRow>
        </div>
      </Section>

      <Section title="Рабочее время" description="При проверке «Я не робот» работа остановится.">
        <div className={cn("settings-schedule-grid start-modal-schedule-range p-0 md:grid-cols-[auto_238px_auto_238px] md:justify-start", disabled && "opacity-60")}>
          <span className="start-modal-schedule-range-word">С</span>
          <AppleTimePicker ariaLabel="Начало работы" disabled={disabled} onChange={(windowStartLocalTime) => setWorkMode({ schedulePolicy: { ...workMode.schedulePolicy, windowStartLocalTime } })} value={workMode.schedulePolicy.windowStartLocalTime} />
          <span className="start-modal-schedule-range-word">ДО</span>
          <AppleTimePicker ariaLabel="Конец работы" disabled={disabled} onChange={(windowEndLocalTime) => setWorkMode({ schedulePolicy: { ...workMode.schedulePolicy, windowEndLocalTime } })} value={workMode.schedulePolicy.windowEndLocalTime} />
        </div>
      </Section>
    </div>
  )
}

function ResultsTab({
  onAddUnwantedEmployerRule,
  onAddUnwantedKeywordRule,
  onDeleteLocalProductData,
  onExportDiagnostics,
  onReconnectWorkspace,
  resultsTable,
  workspace,
}: {
  onAddUnwantedEmployerRule?: (rule: string) => void
  onAddUnwantedKeywordRule?: (rule: string) => void
  onDeleteLocalProductData?: (scope: LocalProductDataDeleteScope) => void
  onExportDiagnostics?: () => void
  onReconnectWorkspace?: () => void
  resultsTable?: SettingsResultsTableProjection
  workspace?: SettingsWorkspaceProjection
}) {
  return (
    <div className="settings-results-host grid gap-4">
      <ResultsTableView
        {...(resultsTable ?? { errorMessage: "", headers: [], rows: [], state: "ready", title: "Результаты появятся после завершения сессии" })}
        onAddUnwantedEmployerRule={onAddUnwantedEmployerRule}
        onAddUnwantedKeywordRule={onAddUnwantedKeywordRule}
        variant="section"
      />
      <DataStorageSection
        onDeleteLocalProductData={onDeleteLocalProductData}
        onExportDiagnostics={onExportDiagnostics}
        onReconnectWorkspace={onReconnectWorkspace}
        workspace={workspace}
      />
    </div>
  )
}

function DataStorageSection({
  onDeleteLocalProductData,
  onExportDiagnostics,
  onReconnectWorkspace,
  workspace,
}: {
  onDeleteLocalProductData?: (scope: LocalProductDataDeleteScope) => void
  onExportDiagnostics?: () => void
  onReconnectWorkspace?: () => void
  workspace?: SettingsWorkspaceProjection
}) {
  const folderLabel = workspace?.folder?.pathLabel ?? workspace?.folder?.name ?? "Папка данных не выбрана"
  const workspaceStatus = !workspace?.folder
    ? "не выбрана"
    : workspace.accessStatus === "permission_lost" ? "нужно переподключить" : "доступна"

  function confirmDelete(scope: LocalProductDataDeleteScope, label: string) {
    if (!onDeleteLocalProductData) return
    if (window.confirm(`${label}? Действие сбрасывает только указанное локальное состояние NN.`)) onDeleteLocalProductData(scope)
  }

  return (
    <Section title="Данные и хранение" description="Папка данных, диагностика и локальные действия с данными NN.">
      <div className="grid gap-3 rounded-lg border bg-surface p-4 text-sm leading-6">
        <div className="grid gap-1">
          <strong>Рабочая папка</strong>
          <span>{folderLabel}</span>
          <span className="text-muted-foreground">Статус: {workspaceStatus}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {onReconnectWorkspace ? (
            <Button disabled={!workspace?.folder} onClick={onReconnectWorkspace} size="sm" variant="outline">
              Переподключить папку
            </Button>
          ) : null}
          <Button disabled={!onExportDiagnostics} onClick={onExportDiagnostics} size="sm" variant="outline">
            Экспорт диагностики
          </Button>
        </div>
        <p className="text-muted-foreground">
          {onDeleteLocalProductData
            ? "Действия ниже сбрасывают настройки интерфейса или состояние текущей сессии. Это не полное удаление всех сохранённых сессий и файлов NN."
            : "NN хранит настройки, журнал, результаты и диагностические снимки локально на этом компьютере."}
        </p>
        {onDeleteLocalProductData ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => confirmDelete("settings", "Сбросить настройки интерфейса")} size="sm" variant="outline">
              Сбросить настройки
            </Button>
            <Button onClick={() => confirmDelete("session_artifacts", "Сбросить артефакты текущей сессии")} size="sm" variant="outline">
              Сбросить текущую сессию
            </Button>
            <Button onClick={() => confirmDelete("all_local_product_data", "Сбросить текущую сессию и настройки")} size="sm" variant="outline">
              Сбросить сессию и настройки
            </Button>
          </div>
        ) : null}
        {onDeleteLocalProductData ? (
          <p className="text-muted-foreground">
            Полное удаление всех сохранённых сессий и файлов NN одной кнопкой пока готовится. Данные входа отдельного аккаунта уже можно удалить на странице «Аккаунты».
          </p>
        ) : (
          <p className="text-muted-foreground">
            Полное удаление данных NN из настроек пока недоступно. Данные входа отдельного аккаунта можно удалить на странице «Аккаунты».
          </p>
        )}
      </div>
    </Section>
  )
}

function GeneralSettingsTab({ onTestNotificationSound, patch, state }: { onTestNotificationSound?: () => void; patch: PatchSettings; state: SettingsDialogState }) {
  const general = state.general
  const setGeneral = (patchValue: Partial<GeneralSettings>) => patch((state) => ({ ...state, general: { ...state.general, ...patchValue } }))

  return (
    <Section title="Настройки">
      <div className="settings-two-column-grid grid gap-3 md:grid-cols-2">
        <ControlRow title="Звуки">
          <div className="flex flex-wrap items-center gap-2">
          <ProductSwitch aria-label="Звуки" checked={general.soundsEnabled} className="settings-dialog-switch" onCheckedChange={(soundsEnabled) => setGeneral({ soundsEnabled })} />
            <Button disabled={!onTestNotificationSound} onClick={onTestNotificationSound} size="sm" type="button" variant="outline">
              Проверить
            </Button>
          </div>
        </ControlRow>
        <ControlRow title="Тема">
          <ThemeModeControl value={general.themeMode} onChange={(themeMode) => setGeneral({ themeMode })} />
        </ControlRow>
        <ControlRow
          description="При включении этой функции браузер станет чуть менее локальным и будет обращаться в мир за списками блокировок. Реклама убирается только на обычных сайтах: страницы hh.ru и DeepSeek остаются нетронутыми, чтобы не мешать работе NN."
          title="Блокировать рекламу"
        >
          <ProductSwitch
            aria-label="Блокировать рекламу"
            checked={general.adBlockEnabled}
            className="settings-dialog-switch"
            onCheckedChange={(adBlockEnabled) => setGeneral({ adBlockEnabled })}
          />
        </ControlRow>
      </div>
    </Section>
  )
}

function Section({ aside, children, description, title }: { aside?: ReactNode; children: ReactNode; description?: string; title: string }) {
  return (
    <section className="grid gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="start-modal-section-title">{title}</h3>
          {description ? <p className="start-modal-section-copy mt-1">{description}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

function ControlRow({
  aside,
  children,
  description,
  disabled,
  title,
}: {
  aside?: ReactNode
  children: ReactNode
  description?: string
  disabled?: boolean
  title: string
}) {
  return (
    <div className={cn("grid gap-3 rounded-lg border bg-surface p-3", disabled && "opacity-60")}>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <strong className="text-sm">{title}</strong>
          {aside}
        </div>
        {description ? <FieldDescription className="mt-1">{description}</FieldDescription> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

const themeModeOptions: Array<{ icon: ReactNode; label: string; value: ThemeMode }> = [
  { icon: <Check className="h-4 w-4" aria-hidden="true" />, label: "Системная", value: "system" },
  { icon: <Sun className="h-4 w-4" aria-hidden="true" />, label: "Светлая", value: "light" },
  { icon: <Moon className="h-4 w-4" aria-hidden="true" />, label: "Темная", value: "dark" },
]

function ThemeModeControl({ onChange, value }: { onChange: (value: ThemeMode) => void; value: ThemeMode }) {
  const moveFocus = (currentValue: ThemeMode, direction: -1 | 1, currentTarget: HTMLButtonElement) => {
    const currentIndex = themeModeOptions.findIndex((option) => option.value === currentValue)
    const nextIndex = wrapIndex(currentIndex + direction, themeModeOptions.length)
    const nextValue = themeModeOptions[nextIndex]?.value
    if (!nextValue) return
    onChange(nextValue)
    const radios = currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    radios?.[nextIndex]?.focus()
  }

  return (
    <div className="settings-theme-control" role="radiogroup" aria-label="Тема интерфейса">
      {themeModeOptions.map((option) => (
        <button
          aria-checked={value === option.value}
          className="settings-theme-choice"
          data-active={value === option.value || undefined}
          key={option.value}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
            event.preventDefault()
            moveFocus(option.value, event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1, event.currentTarget)
          }}
          role="radio"
          tabIndex={value === option.value ? 0 : -1}
          type="button"
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

function SelectField<T extends string>({
  disabled,
  label,
  onValueChange,
  options,
  value,
}: {
  disabled?: boolean
  label: string
  onValueChange: (value: T) => void
  options: Array<{ label: string; value: T }>
  value: T
}) {
  return (
    <Select disabled={disabled} value={value} onValueChange={(value) => onValueChange(value as T)}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const timeHours = Array.from({ length: 24 }, (_, index) => index)
const timeMinutes = Array.from({ length: 60 }, (_, index) => index)
const timeWheelOffsets = [-1, 0, 1]
const timeWheelDragStepPx = 24

function AppleTimePicker({
  ariaLabel,
  disabled,
  onChange,
  value,
}: {
  ariaLabel: string
  disabled?: boolean
  onChange: (value: string) => void
  value: string
}) {
  const { hour, minute } = parseTime(value)

  return (
    <div aria-label={ariaLabel} className="start-modal-apple-time-picker">
      <div className="start-modal-apple-time-shell">
        <TimeWheel disabled={disabled} label={`${ariaLabel}: часы`} onChange={(nextHour) => onChange(formatTime(nextHour, minute))} value={hour} values={timeHours} />
        <span className="start-modal-apple-time-colon">:</span>
        <TimeWheel disabled={disabled} label={`${ariaLabel}: минуты`} onChange={(nextMinute) => onChange(formatTime(hour, nextMinute))} value={minute} values={timeMinutes} />
      </div>
    </div>
  )
}

function TimeWheel({
  disabled,
  label,
  onChange,
  value,
  values,
}: {
  disabled?: boolean
  label: string
  onChange: (value: number) => void
  value: number
  values: number[]
}) {
  const listboxId = useId()
  const dragRef = useRef<{ pointerId: number; startIndex: number; startY: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const selectedIndex = Math.max(0, values.indexOf(value))
  const chooseByOffset = (offset: number) => {
    if (!disabled) onChange(values[wrapIndex(selectedIndex + offset, values.length)])
  }

  return (
    <div
      aria-activedescendant={`${listboxId}-${pad2(value)}`}
      aria-disabled={disabled}
      aria-label={label}
      className="start-modal-time-wheel"
      data-dragging={dragging}
      onKeyDown={(event) => {
        if (disabled || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
        event.preventDefault()
        chooseByOffset(event.key === "ArrowDown" ? 1 : -1)
      }}
      onPointerDown={(event) => {
        if (disabled) return
        event.currentTarget.setPointerCapture(event.pointerId)
        dragRef.current = { pointerId: event.pointerId, startIndex: selectedIndex, startY: event.clientY }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (disabled || !drag || drag.pointerId !== event.pointerId) return
        const steps = Math.round((event.clientY - drag.startY) / timeWheelDragStepPx)
        onChange(values[wrapIndex(drag.startIndex + steps, values.length)])
      }}
      onPointerUp={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return
        dragRef.current = null
        setDragging(false)
      }}
      role="listbox"
      tabIndex={disabled ? -1 : 0}
    >
      {timeWheelOffsets.map((offset) => {
        const option = values[wrapIndex(selectedIndex + offset, values.length)]
        return (
          <button aria-selected={offset === 0} className="start-modal-time-wheel-option" data-distance={Math.abs(offset)} data-selected={offset === 0} disabled={disabled} id={`${listboxId}-${pad2(option)}`} key={offset} onClick={() => onChange(option)} role="option" tabIndex={-1} type="button">
            {pad2(option)}
          </button>
        )
      })}
    </div>
  )
}

function AddRule({
  disabled,
  error,
  label,
  onAdd,
  onChange,
  placeholder,
  value,
}: {
  disabled?: boolean
  error?: string
  label: string
  onAdd: () => void
  onChange: (value: string) => void
  placeholder: string
  value: string
}) {
  const inputId = useId()

  return (
    <div className="grid gap-2">
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupInput>
          <Input
            disabled={disabled}
            id={inputId}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              onAdd()
            }}
            placeholder={placeholder}
          />
        </InputGroupInput>
        <InputGroupAddon>
          <Button disabled={disabled} type="button" size="icon" variant="outline" onClick={onAdd} aria-label={`Добавить: ${label}`}>
            <Plus className="h-4 w-4" />
          </Button>
        </InputGroupAddon>
      </InputGroup>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  )
}

function RuleBadges({ items, onRemove }: { items: string[]; onRemove: (item: string) => void }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">Список пуст.</p>
  return (
    <div className="flex min-h-8 flex-wrap items-start gap-1.5">
      {items.map((item) => (
        <Badge key={item} variant="outline" className="gap-1 pr-1">
          <span className="max-w-[190px] truncate">{item}</span>
          <Button className="settings-rule-remove-button" type="button" variant="ghost" size="icon" aria-label={`Удалить ${item}`} onClick={() => onRemove(item)}>
            <X className="h-3 w-3" />
          </Button>
        </Badge>
      ))}
    </div>
  )
}

function BooleanPreview({ query }: { query: string }) {
  const tokens = useMemo(() => booleanPreviewTokens(query), [query])
  if (!query.trim()) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tokens.map((token, index) =>
        token.kind === "operator" ? (
          <span key={`${token.label}-${index}`} className="px-1 text-xs font-bold text-foreground">
            {normalizeOperator(token.label)}
          </span>
        ) : token.kind === "paren" ? (
          <span key={`${token.label}-${index}`} className="text-xs font-bold">
            {token.label}
          </span>
        ) : (
          <Badge key={`${token.label}-${index}`} variant="outline">
            {token.label}
          </Badge>
        ),
      )}
    </div>
  )
}

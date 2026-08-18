# Browser domain

NN Browser keeps ordinary browsing navigation separate from persistent account identities so several legitimate signed-in sessions can coexist without mixing site data.

## Language

**Account Space**:
A persistent, locally isolated browser identity that owns signed-in sessions, cookies, permissions, and site data. Closing a tab does not delete its Account Space.
_Avoid_: Profile, account tab

**Shared DeepSeek Account Health**:
Durable knowledge that one DeepSeek Account Space needs a new login or a temporary cooling period. It is shared by auto-apply, Candidate CRM, and the account dispatcher, and changes only from positive account-specific provider evidence.
_Avoid_: Live page loading state, session quarantine, generic browser error

**DeepSeek Session Quarantine**:
A current-session decision to stop assigning new work to one DeepSeek Account Space after an account-specific failure. Restart clears this session decision without erasing durable login or cooling knowledge.
_Avoid_: Shared account health, pause, permanent ban

**Live Provider Availability**:
An ephemeral observation that a provider page is ready, busy, loading, or presently unreadable. It informs immediate scheduling but never damages durable account health by itself.
_Avoid_: Account health, quarantine

**Browser Tab**:
One open page inside an Account Space. Several Browser Tabs may share one Account Space and therefore the same signed-in session.
_Avoid_: Space, account

**Browser Library**:
The device-local history, bookmarks, and download records. History and downloads retain their Account Space attribution; bookmarks are shared across Account Spaces.
_Avoid_: Cloud profile, server history

**Browser Library Preview**:
The bounded hot-shell summary: six newest bookmarks, exact bookmark/download counts, current-page bookmark state, and revision. The complete searchable collections are read only through Browser Library pages.
_Avoid_: Full library snapshot, source truth export

**Runtime Hot Projection**:
The bounded status projection sent during polling and command acknowledgement. It keeps counters, controls, current work, and a recent journal tail; complete journal/results arrays are deliberately outside this transport.
_Avoid_: Runtime source truth, export snapshot, silently truncated archive

**Runtime Detail Page**:
A snapshot-bound page of the complete derived journal or results. Pages are loaded only for an explicit user surface or export and are rejected when their Runtime snapshot id is stale.
_Avoid_: Periodic full projection, renderer-selected session data

**Candidate CRM Observation**:
A read-only, time-stamped fact collected from a candidate's own signed-in career surfaces. Observations preserve source and account attribution and do not themselves decide what the candidate should do.
_Avoid_: Recommendation, AI conclusion

**Candidate CRM Source Revision**:
A durable monotonic number that advances only when source facts used by Situation Analytics change. It proves source ordering; it is not a timestamp, collection-run number, or count of changed rows.
_Avoid_: UI refresh counter, analytics schema version

**Situation Analytics Checkpoint**:
The last Candidate CRM Source Revision fully projected for one exact HH Subject scope. An incremental projection may advance it only from the matching prior revision; any revision or scope mismatch requires a full recovery backfill.
_Avoid_: Best-effort cache marker, collection timestamp

**Candidate CRM Overview Projection**:
A bounded read model for the workspace summary. It intentionally excludes the full activity archive, is keyed by the durable source revision, and expires at the next exact time-dependent status boundary.
_Avoid_: Source truth, export archive, arbitrary time-to-live cache

**Company Activity Page**:
A cursor-paged projection of the complete activity for one company selected by the user. The main process resolves the company and its Hiring Opportunities from its own snapshot; renderer input never grants access to arbitrary account or entity identifiers.
_Avoid_: Truncated timeline, global activity dump, renderer-owned query scope

**Conversation Actor**:
The origin of one conversation event: the candidate, a human recruiter, an automation participant, or the conversation system. Actor classification follows explicit provider metadata when available and uses visual signatures only as fallback evidence.
_Avoid_: Sender type inferred from message wording alone

**Conversation Turn**:
The side expected to send the next substantive chat message. Human recruiters and automation participants are one external side; system events never take a turn, and an explicit per-conversation opt-out prevents the CRM autopilot from replying there.
_Avoid_: Ball, unread state, global autopilot state

**Hiring Opportunity**:
One candidate-side hiring process for a specific company and vacancy, linked to its negotiation or invitation, resume, and conversation when those exist. Several Hiring Opportunities may belong to one company and keep independent outcomes.
_Avoid_: Company status, chat

**Tracked Vacancy**:
The user-facing CRM representation of one Hiring Opportunity. It is shown as a vacancy with its current status and history; “process” remains an internal modeling term and is not CRM interface vocabulary.
_Avoid_: Process, opportunity

**Hiring Stage**:
The provider-backed position of one Hiring Opportunity in the hiring process. It remains independent from conversation mode, waiting party, required action, and company interest.
_Avoid_: CRM status

**Employer Reaction**:
Any provider-backed event after an application that proves the employer side acted, including a view, message, invitation, interview transition, offer, or rejection.
_Avoid_: Interest, positive response

**Employer Reply**:
An external-side chat message linked unambiguously to a Hiring Opportunity, whether written by a human recruiter or employer automation.
_Avoid_: Human contact, candidate message, system event

**Interest Signal**:
A historical Hiring Opportunity event proved either by an external-resource link in its chat, or by more than one attributable resume view together with a human recruiter message. An explicit refusal is never an Interest Signal, but a later refusal does not erase that the earlier signal happened.
_Avoid_: Current opportunity state, probability of hire, any reply, company-level view guessed onto one vacancy

**Active Interest**:
An Interest Signal whose Hiring Opportunity has not subsequently been closed by an explicit provider or conversation rejection. Later positive evidence may reopen the opportunity; CRM2's current funnel counts Active Interest, while its activity timeline preserves historical Interest Signals.
_Avoid_: Historical interest event, any employer reaction, permanent rejection

**Negotiation Stage**:
An interview-or-later process state backed by an HH fact, explicit candidate confirmation, or versioned AI classification with cited evidence.
_Avoid_: Any chat, heuristic interest, unreviewed model guess

**Required Action**:
One concrete next step expected from the candidate, backed by a provider fact or cited conversation evidence. A Required Action is not a Hiring Stage.
_Avoid_: Recommendation without evidence

**Company Interest**:
An explainable tier aggregating current Hiring Opportunities, human contact, process movement, and resume-view observations for one company. It is always accompanied by evidence and never replaces per-opportunity stages.
_Avoid_: Opaque score, probability of hire

**Company Intelligence Level**:
The evidence-backed depth of one CRM2 company record. Level 1 reuses vacancy facts and Fit Capsules already produced by auto-apply; Level 2 adds one deterministic HH company-and-vacancies snapshot after more than two resume views or any non-rejection company message; Level 3 adds a separately confirmed AI synthesis and web research report. A trigger makes work eligible but never grants consent for Level 3.
_Avoid_: Company Interest, subscription tier, automatic AI escalation

**Company Snapshot**:
The deterministic Level 2 capture of an HH employer profile and its deduplicated current vacancies. The first signal captures it once; optional daily watch stores a brief dated history row only when content changes, while manual refresh is always explicit. A legacy Employer Detail is useful evidence but is not a complete Company Snapshot.
_Avoid_: Live company page, AI report, periodically re-scraping every company

**Company Research Report**:
A task-bound Level 3 DeepSeek interpretation of one company's bounded local evidence plus explicitly enabled web search. Every run requires fresh user confirmation, cannot send or submit anything to an employer, and does not grant reusable Autopilot or daily-summary consent.
_Avoid_: Deterministic Company Snapshot, autonomous background research, hiring probability

**Company Representative**:
A named person connected to one company, with an optional role and contact channels. The current CRM2 source is an explicit manual entry; future provider extraction must preserve source and evidence instead of silently overwriting the candidate's record.
_Avoid_: Chat participant without a company link, raw contact string, automatically inferred identity

**Candidate Knowledge**:
Candidate-authored or candidate-confirmed facts reused by auto-apply, CRM replies, and questionnaires alongside the main Candidate Profile. Provider text and model guesses never become Candidate Knowledge.
_Avoid_: Prompt context, scraped profile, AI memory

**Fit Contract**:
A candidate-confirmed, bounded list of HARD and SOFT vacancy checks compiled from the Candidate Profile or edited manually. It is versioned independently, contains human-readable criteria only in encrypted CRM, and is frozen into a Session Snapshot before vacancy processing starts.
_Avoid_: Candidate Profile, live settings, market PAY/FACTS, model route

**Fit Contract Revision**:
One immutable, append-only confirmation of a Fit Contract. Its store-assigned monotonic `contractRev` identifies the exact check vocabulary used by personal Stage 1 evaluation; a newer confirmation never overwrites an older revision.
_Avoid_: Candidate Profile revision, analytics schema version, UI draft

**Stale Fit Contract**:
A confirmed Fit Contract whose parent `candidateProfileId` differs from the current Candidate Profile revision. Staleness is computed, not stored; the candidate may deliberately reuse the older revision before starting an AI session.
_Avoid_: Invalid contract, expired data, automatic recompilation

**Contract-Bound Fit Detail**:
The personal Stage 1 result whose expected keys come from the frozen Fit Contract. Any HARD FAIL yields BAD; otherwise a SOFT FAIL, PARTIAL, or UNKNOWN yields MEH; all other verdicts yield GOOD. Old sessions without a contract retain the fixed seven-check parser.
_Avoid_: PAY/FACTS market capsule, free-form reasoning, authoritative model route

**Check Measurement**:
What a Fit Contract check can be observed by beyond its verdict: `binary`, `threshold` (a number and its unit), `scale` (2–5 ordered bands, worst to best), `category` (a short area tag), or `composite` (verdict only). Assigned once by the compiler, frozen with the revision, and the same value decides the Stage 1 prompt line, the accepted parser keys, the aggregate, and the dashboard card. A contract compiled before measurements existed reads as `binary`.
_Avoid_: verdict, route, UI chart type, analytics schema version

**Fit Observation**:
The optional `band`, `value`, or `tag` a Stage 1 answer carries next to a verdict. It exists only for statistics and never changes the route: a malformed observation is dropped while its verdict survives, and a vacancy silent about the number is UNKNOWN with no number rather than a failure.
_Avoid_: verdict, PAY floor, model reasoning, evidence ref

**Candidate Owner**:
The one person whose job search this local NN workspace serves. Candidate Profile and Candidate Knowledge belong to the Candidate Owner and are intentionally shared across that person's HH Account Spaces; provider observations and external mutations remain scoped to the verified HH Subject. A different physical candidate requires a separate local workspace rather than another Account Space.
_Avoid_: HH Subject, Account Space, browser user

**HH Subject**:
The currently verified applicant identity inside one HH Account Space. It scopes provider observations, conversations, autopilot work and processed-vacancy history; it is derived from stable non-credential provider identifiers and never from cookies or login text. If the HH Subject cannot be verified, existing facts may remain visible but no external autopilot mutation is allowed.
_Avoid_: Account Space, cookie identity, Candidate Knowledge owner

**Autopilot Work Item**:
One durable candidate-side action performed by NN, currently either replying to a conversation or completing a questionnaire. Its state distinguishes queued work, live execution, human help, confirmed completion, and an uncertain external mutation.
_Avoid_: Browser job, background tab

**Autopilot Agenda**:
A read-only view of current, upcoming, blocked, and recently completed Autopilot Work Items. It never becomes a second workflow store.
_Avoid_: Task database, workflow engine

**Opportunity Autopilot Control**:
A persistent per-Hiring-Opportunity opt-out that disables every present and future Autopilot Work Item for that vacancy while leaving the global autopilot and other Hiring Opportunities active. A conversation opt-out is narrower and affects only one existing chat.
_Avoid_: Global pause, conversation mute, terminal Hiring Stage

**Uncertain External Mutation**:
A submit or send attempt whose external result cannot be proven after interruption. NN must reconcile it or ask the candidate before retrying an irreversible action.
_Avoid_: Failed request, automatic retry

**Prior Vacancy Work**:
The HH Subject-scoped memory of what NN already did with one vacancy. Its disposition is exactly one of completed, reusable, retryable, uncertain external mutation, or manual action; only completed work is silently excluded, while every other disposition preserves its next safe action and evidence.
_Avoid_: Processed vacancy ID, generic history row

**Turbo Mode**:
An explicit per-session mode that processes several vacancies at once, with no more than one active vacancy per ready DeepSeek Account Space. Standard mode remains the default.
_Avoid_: Faster DeepSeek setting, global parallelism

**Turbo Lane**:
One vacancy's isolated workflow while it exclusively uses one DeepSeek Account Space in Turbo Mode.
_Avoid_: Thread, tab, account rotation slot

**Free Cashier Dispatch**:
The Turbo Mode rule where the first healthy Turbo Lane to finish takes the next dependency-ready vacancy.
_Avoid_: Revolver rotation, round robin

**Response Mutation Lease**:
The session-wide exclusive right for one Turbo Lane to inspect, fill, or submit an HH response surface while shared pacing and mutation evidence are authoritative.
_Avoid_: DeepSeek lease, browser focus

## Desktop shell boundary

Electron supplies Chromium page rendering, isolated persistent Sessions, WebContentsView, native Menu/dialog/download APIs, and OS-backed safeStorage. It does not ship Chrome's `//chrome/browser/ui/views` shell, password manager, Safe Browsing verdict UI, Translate, Cast, profiles, or session-restore service. Those capabilities must be implemented honestly at product level; never expose decorative controls that imply unavailable security.

The current shell provides native page/tab/application context menus, history/bookmarks/downloads, per-origin site permissions, page zoom/find/print/save, crash/load failure recovery, and a manual local password vault. The vault is not Chromium Autofill: it fills only after an explicit user action and never reveals stored passwords.

Native menus must stay in the Electron main process. A DOM popover cannot reliably overlay a `WebContentsView`; toolbar and site-info triggers therefore send only a validated anchor point over IPC and main opens `Menu.popup()`.

Permission decisions are durable per `Account Space + canonical origin + scope`. Multi-scope media decisions commit in one store mutation. Corrupt permission storage fails closed, and reset/clear/delete/dispose invalidates any permission dialog that was already open before its answer can be applied.

Window close is a bounded quiesce-and-flush barrier: stop IPC/menu/download producers, drain desktop mutations, downloads, profile, and preferences, then allow the internal close. Never reintroduce writes after the barrier begins.

Remote pages are untrusted. Keep sandbox, context isolation, web security, TLS verification, Account Space partitioning, bounded favicon fetching, permission origin checks, and packaged DevTools policy intact.

## Provider contract boundary

Provider contracts contain stable command/observation DTOs and pure semantics
such as HH URL canonicalization, response-surface classification matrices, and
evidence predicates. Runtime may depend on these contracts but never on DOM
readers, selectors, click/fill implementations, or page-recognition modules.

Prompt assets and parsers are deliberately dumb: they load, render, and parse
author-approved text. Runtime ministries assemble those prompts from Runtime
State and own all product decisions, projections, fallback policy, and workflow
sequencing.

## Product host

Electron is the only product host. Runtime bridge/kernel contracts live under
`src/desktop`; isolated provider jobs live under `src/page-agent`. HH/DeepSeek
DOM probes and selectors live only under adapter page-recognition modules.
There is no MV3 service worker, Chrome runtime port, extension manifest, or
sidepanel release target.

## Visual system boundary

`interface/external-surfaces/product-design-system.css` is the single source of truth for Material 3 color, shape, motion, and Roboto Flex typography across the Electron shell, NN panel, portals, dialogs, and standalone interface previews. Shell-local `--m3e-*` names may exist only as aliases to `--nn-*`; do not add a second light/dark palette. Responsive NN content embedded in the 45% panel must use the named `nn-native-panel` container, not viewport media queries.

Roboto Flex applies to all app-rendered UI, including diagnostic text. Electron/Windows native `Menu`, `dialog`, title-bar controls, and third-party web pages keep their native or site-owned fonts. Development windows load `build/icon.png`; packaged Windows artifacts receive the same brand icon through electron-builder.

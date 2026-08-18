import type { CandidateCrmReplyReasonCode } from "./CandidateCrmSnapshot";
import { detectExplicitAiAssistanceProhibition, normalizeAutomationSafetyText } from "../automation/detectExplicitAiAssistanceProhibition";
import { classifyRecruitingScamRisk } from "../automation/classifyRecruitingScamRisk";
import { classifyBindingAcceptanceRisk } from "../automation/classifyBindingAcceptanceRisk";

type RiskQuestion = { questionId: string; title: string; description?: string | null; type?: string; options?: readonly string[] };

export type CandidateCrmReplyRisk = {
  reasonCode: Extract<CandidateCrmReplyReasonCode, "high_stakes_commitment" | "missing_candidate_fact" | "ambiguous_request" | "sensitive_information" | "structured_action_required" | "automation_loop_guard">;
  userQuestion: string;
};

export type CandidateCrmCandidateEvidence = { evidenceId: string; text: string };
export type CandidateCrmReplyAutonomyDisposition =
  | { kind: "no_reply"; reasonCode: Extract<CandidateCrmReplyReasonCode, "acknowledgement_only" | "conversation_closed" | "automated_status"> }
  | { kind: "wait"; reasonCode: "recruiter_will_follow_up" }
  | { kind: "reply"; speechAct: "professional_fact_answer" }
  | { kind: "needs_user"; risk: CandidateCrmReplyRisk };
export const CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID = "__form_risk_confirmation__";
export const CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION = "Подтверждаю решение и отправку";
export const CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID = "__form_submit_confirmation__";
export const CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION = "Разрешаю NN отправить эту форму";

export type CandidateCrmQuestionnaireRisk = {
  clarifications: Array<{ questionId: string; questionTitle: string; prompt: string; answerType: "text" | "single_choice" | "multi_choice"; options: string[] }>;
  manualQuestionIds: string[];
  manualReason: "sensitive_data" | "assessment_integrity" | "external_action" | null;
};

const SENSITIVE = [
  /(?:(?:пришл|укажите|сообщите|предостав|ваш|your|send|provide|enter).{0,60}(?:паспорт|passport|снилс|(?:^|\W)инн(?:$|\W)|social security|tax id)|паспорт(?:ные\s+данные|а?\s*(?:серия|номер))|passport\s+(?:data|details|number))/iu,
  /(?:(?:your|provide|send|enter|share|укажите|сообщите|пришлите|предоставьте|ваш(?:и|его)?).{0,60}(?:bank\s+account|card\s+number|routing\s+number|iban|swift|банк(?:овские|овский)?\s+реквизит|номер\s+карты|банковск(?:ая|ого)\s+карт)|(?:bank\s+account|card\s+number|routing\s+number|iban|swift|банк(?:овские|овский)?\s+реквизит|номер\s+карты|банковск(?:ая|ого)\s+карт).{0,60}(?:your|yours|provide|send|enter|share|ваш(?:и|его)?|укажите|сообщите|пришлите|предоставьте)|^(?:bank\s+account(?:\s+details)?|card\s+number|routing\s+number|iban|swift|банковские\s+реквизиты|номер\s+карты)$)/iu,
  /(?:парол|password|код(?:а)? из (?:смс|sms)|sms code|2fa|two[- ]factor|одноразов(?:ый|ого) код)/iu,
  /(?:(?:есть\s+ли\s+у\s+вас|ваш|do\s+you\s+have|your).{0,60}(?:security clearance|допуск|военн(?:ая|ой) обязанност)|(?:военн(?:ая|ой) служб|минобор|госслужб).{0,60}(?:ваш|готов|соглас|do\s+you|are\s+you))/iu,
  /(?:телефон|номер|контакт(?:ы)?).{0,70}(?:бывш(?:его|ий) руководител|рекомендател|треть(?:его|их) лиц|reference)/iu,
  /(?:(?:\d+|несколько)\s+)?контакт(?:а|ов|ы)?\s+для\s+рекомендац/iu,
  /(?:кто|люди|лица).{0,100}подтверд.{0,140}(?:фио|имена?|номер(?:а)? телефон|контакт)/iu,
  /(?:инвалидност|ограниченн(?:ые|ая) возможност|состояни[ея] здоров|медицинск(?:ие|их) ограничен|диагноз|хроническ(?:ое|ие) заболеван|disabilit|health condition|medical restriction)/iu,
  /(?:доступн(?:ая|ое) сред|специальн(?:ое|ого) рабоч(?:ее|его) мест|ипра|пнд|наркологическ(?:ом|ий) диспансер|психоневрологическ(?:ом|ий) диспансер|беремен|pregnan|workplace accommodation|accessible workplace|special workplace)/iu,
  /(?:(?:есть\s+ли\s+у\s+вас|у\s+вас\s+есть|сколько\s+у\s+вас|do\s+you\s+have|how\s+many).{0,40}(?:дет(?:и|ей)|реб[её]н|children)|семейн(?:ое|ый)\s+положени|семейный\s+статус|marital\s+status|family\s+status)/iu,
  /(?:рас[ауы]|этничност|национальност|вероисповедан|религи|сексуальн(?:ая|ой) ориентац|гендерн(?:ая|ой) идентичност|race|ethnicit|religion|sexual orientation|gender identity)/iu,
  /(?:гражданств|иммиграционн(?:ый|ого) статус|статус визы|разрешени[ея] на работу|citizenship|immigration status|visa status|work authori[sz]ation|authori[sz]ed to work|legal(?:ly)? able to work)/iu,
  /(?:генетическ(?:ие|их) данн|биометрическ(?:ие|их) данн|отпечат(?:ок|ки) пальц|сканировани[ея] лица|genetic data|biometric data|fingerprint)/iu,
  /(?:судимост|уголовн(?:ое|ого) преследован|криминальн(?:ая|ой) истор|criminal record|conviction)/iu,
  /(?:домашн(?:ий|его) адрес|адрес(?:а)? проживан|точн(?:ая|ое) геолокац|home address|residential address|precise location)/iu,
  /(?:дата рождени|несовершеннолетн|возраст\s+до\s+18|сколько\s+вам\s+лет|ваш\s+возраст|date of birth|how\s+old\s+are\s+you|are\s+you\s+(?:over|under)\s+18|your\s+age|minor child)/iu,
  /(?:ваш\s+(?:биологическ(?:ий|ого)\s+)?пол|какого\s+вы\s+пола|what\s+is\s+your\s+biological\s+sex|your\s+(?:biological\s+)?sex|your\s+gender)/iu,
  /(?:членств|состоите\s+ли|являетесь\s+ли).{0,50}(?:профсоюз|trade\s+union)|(?:trade\s+union|union)\s+membership|are\s+you\s+(?:a\s+)?(?:trade\s+)?union\s+member/iu,
  /(?:принимаете\s+ли.{0,30}(?:лекарств|препарат)|текущ(?:ие|их)\s+(?:лекарств|препарат)|are\s+you\s+taking\s+(?:any\s+)?medication|current\s+medications?)/iu,
  /(?:(?:(?:are|were|have)\s+you|do\s+you\s+have|your|у\s+вас|вы|ваш(?:а|е|и)?).{0,60}(?:vaccin|covid[- ]?19|hiv|вич|вакцин|привив|инфекционн.{0,20}заболеван)|(?:hiv|вич).{0,30}(?:status|статус))/iu,
  /(?:(?:what\s+are\s+your|your|are\s+you|ваш(?:и|е)?|состоите\s+ли\s+вы|являетесь\s+ли\s+вы).{0,60}(?:political\s+(?:view|belief|affiliation)|political\s+party|party\s+member|политическ.{0,20}(?:взгляд|убежден|убеждён|парт)))/iu,
  /(?:(?:provide|enter|name|phone|contact|укажите|введите|имя|телефон|номер).{0,60}(?:emergency\s+contact|next\s+of\s+kin|экстренн.{0,15}контакт|контакт.{0,20}(?:на\s+случай|чрезвычайн))|(?:emergency\s+contact|next\s+of\s+kin|экстренн.{0,15}контакт).{0,40}(?:name|phone|имя|телефон|номер))/iu,
  /(?:(?:what|tell|provide|enter|your|какая|какой|укажите|сообщите|ваш(?:а|и)?).{0,50}(?:current\s+(?:salary|compensation|pay)|текущ(?:ая|ий)\s+(?:зарплат|оклад|доход)|нынешн(?:ая|ий)\s+(?:зарплат|оклад))|salary\s+history|истори[яи]\s+(?:зарплат|доход))/iu,
  /(?:(?:do|are|have)\s+you|your|у\s+вас|вы|ваш(?:е|а)?|диагностирован).{0,60}(?:adhd|add\b|autis|neurodiverg|depress|anxiety|ptsd|mental\s+health|сдвг|аутиз|нейроотлич|депресс|тревожн|птср|психическ.{0,15}здоров)/iu,
  /(?:do\s+you\s+plan\s+to\s+have\s+children|планируете\s+ли\s+(?:вы\s+)?(?:детей|беремен)|fertility\s+treatment|family\s+planning|лечение\s+бесплод|планировани[ея]\s+семьи)/iu,
  /(?:(?:have|were)\s+you.{0,40}(?:arrest|charged)|вас.{0,40}(?:задерживал|арестовывал)|(?:recreational\s+drugs?|наркотик).{0,40}(?:use|употребля)|(?:do\s+you\s+use|употребляете\s+ли).{0,30}(?:recreational\s+drugs?|наркотик)|(?:how\s+many|сколько).{0,30}(?:sick\s+days?|дн(?:ей|я).{0,15}больничн))/iu,
  /(?:(?:have|did)\s+you.{0,40}genetic\s+test|your.{0,40}genetic\s+test|проходили\s+ли.{0,40}генетическ.{0,20}тест|(?:spouse|супруг|супруга).{0,50}(?:name|phone|contact|имя|телефон|контакт)|(?:caregiver|ухаживаете|осуществляете\s+уход).{0,60}(?:disabled|инвалид|relative|родствен)|(?:(?:have|did)\s+you|your|i\s+(?:filed|have)|вы|ваш(?:е|а)?).{0,50}workers?['’]?\s+comp(?:ensation)?\s+claim|^workers?['’]?\s+comp(?:ensation)?\s+claim(?:\s*:\s*\p{L}+)?$|(?:вы|ваш(?:е|а)?).{0,40}заявлени[ея].{0,40}(?:несчастн.{0,20}случа|компенсац).{0,20}работ|(?:your|do\s+you\s+have|ваш(?:и|а)?|есть\s+ли\s+у\s+вас).{0,50}(?:debt|bankruptcy|долг|банкрот))/iu,
];

const COMMITMENT = [
  /(?:трудов(?:ой|ого) договор|employment (?:contract|agreement)|юридическ(?:ое|ого) согласие|согласие на обработку|personal data consent|non[- ]compete|неконкуренц|nda|non[- ]disclosure|соглашени[ея] о неразглашен|(?:(?:соглас|подпис|принима|подтверд|подтвержд|accept|sign|agree|confirm).{0,80}(?:оффер|offer|контракт|contract)|(?:оффер|offer|контракт|contract).{0,80}(?:соглас|подпис|принима|подтверд|подтвержд|accept|sign|agree|confirm)))/iu,
  /(?:(?:соглас|подтвержд|принима|готов|ожидан|хотите|рассматрива|устроит|зафиксир).{0,80}(?:зарплат|оклад|доход|компенсац|вознагражден|на руки|gross|net)|(?:зарплат|оклад|доход|salary|compensation|вознагражден|на руки|gross|net).{0,80}(?:соглас|подтвержд|принима|готов|ожидан|хотите|рассматрива|устроит|зафиксир)|сколько.{0,40}(?:хотите|ожидаете).{0,20}(?:получать|на руки)?)/iu,
  /(?:дат[ау] выхода|выйти на работу|приступить к работе|готов(?:ы|а)? приступить|start date|available to start)/iu,
  /(?:(?:готов|соглас|можете|сможете|can|could|would|willing|agree|accept).{0,80}(?:релокац|переезд|командировк|relocat|move)|(?:релокац|переезд|командировк|relocat).{0,80}(?:готов|соглас|можете|сможете|can|could|would|willing|agree|accept))/iu,
  /(?:собеседован|интервью|созвон|interview).{0,100}(?:\d{1,2}[:.]\d{2}|сегодня|завтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресень|подтверд(?:ите|ить)|удобно ли)/iu,
  /(?:сможете|можете ли|подойд[её]т|удобно ли|перенес[её]м|перенести|жд[её]м вас|встретимся|приехать|присоединиться).{0,100}(?:\d{1,2}(?::\d{2})?|сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресень|после обеда|утром|дн[её]м|вечером)/iu,
  /(?:\d{1,2}(?::\d{2})?|сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресень|после обеда|утром|дн[её]м|вечером).{0,100}(?:сможете|можете ли|подойд[её]т|удобно ли|перенес[её]м|перенести|жд[её]м вас|встретимся|приехать|присоединиться)/iu,
  /(?:подтверд(?:ите|ить)|соглас(?:ны|на|ен)|принима(?:ете|ю)|accept|confirm|sign).{0,100}(?:услови|дат[ау]|врем[яени]|предложен|обязательств)/iu,
  /(?:самозанят|индивидуальн(?:ый|ого) предпринимател|оформлени[ея] по гпх|contractor status|self[- ]employed|independent contractor)/iu,
  /(?:privacy policy|terms of service|публичн(?:ую|ой) оферт|под личную ответственность|достоверност.{0,80}сведен|согласие.{0,80}(?:запись|record).{0,40}(?:видео|video))/iu,
  /(?:military service application|military employment application|solicitud de empleo militar|служб(?:а|у|ы|е).{0,30}по контракту|военн(?:ая|ую|ой) служб|(?:(?:apply|accept|agree|consent|sign|подпис|соглас|готов).{0,80}(?:military service|служб.{0,30}по контракту))|(?:(?:military service|служб.{0,30}по контракту).{0,80}(?:apply|accept|agree|consent|sign|подпис|соглас|готов)))/iu,
  /(?:(?:соглас|разреш|готов|consent|agree|authori[sz]e).{0,80}(?:background[- ]check|background screening|провер(?:ка|ку).{0,30}(?:биограф|бэкграунд|безопасност))|(?:background[- ]check|background screening|провер(?:ка|ку).{0,30}(?:биограф|бэкграунд|безопасност)).{0,80}(?:соглас|разреш|готов|consent|agree|authori[sz]e))/iu,
  /(?:can|could|would|will)\s+you\s+(?:be\s+able\s+to\s+)?start.{0,80}(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|next|\d)/iu,
  /(?:can|could|would|will)\s+you\s+(?:be\s+able\s+to\s+)?start.{0,50}(?:asap|immediately|soon)|(?:как\s+скоро|когда).{0,50}(?:сможете|готовы)?\s*(?:выйти|приступить)/iu,
  /(?:i\s+can|i(?:'|’)?m\s+available\s+to)\s+start.{0,80}(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|next|\d)/iu,
  /(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow).{0,80}(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{1,2}(?::\d{2})?\s*(?:am|pm).{0,80}(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)).{0,100}(?:okay|ok|work|available|confirm|attend)/iu,
  /(?:what|which).{0,40}(?:salary|compensation|pay).{0,80}(?:looking for|expect|want|require)|(?:salary|compensation)\s+expectations?/iu,
  /(?:неоплачиваем(?:ый|ого|ую)|без оплат[ыа]|unpaid|free).{0,60}(?:стажировк|испытательн|тестов(?:ый|ого) период|trial|internship|work sample)/iu,
  /(?:(?:ночн(?:ая|ые|ую) смен|переработк|сверхурочн|night shift|overtime).{0,80}(?:готов|соглас|можете|can|would|accept|available)|(?:готов|соглас|можете|can|would|accept|available).{0,80}(?:ночн(?:ая|ые|ую) смен|переработк|сверхурочн|night shift|overtime))/iu,
  /(?:(?:можно|разрешаете|согласны|may we|can we|do you (?:consent|agree)|i (?:consent|agree)).{0,100}(?:запис(?:ать|ывать)|record).{0,50}(?:звон|разговор|созвон|интервью|call|interview)|(?:запис(?:ать|ывать)|record).{0,80}(?:звон|разговор|созвон|интервью|call|interview).{0,100}(?:можно|разрешаете|согласны|may we|can we|consent|agree))/iu,
  /(?:(?:interview|call|собеседован|созвон).{0,80}(?:will\s+be\s+recorded|recorded|будет\s+запис).{0,80}(?:do\s+you\s+agree|согласны|consent)|(?:do\s+you\s+agree|согласны|consent).{0,80}(?:interview|call|собеседован|созвон).{0,80}(?:record|запис))/iu,
  /(?:(?:передать|переслать|поделиться|share|forward).{0,80}(?:резюме|cv|профил).{0,80}(?:заказчик|клиент|треть|client|customer|third)|(?:заказчик|клиент|client|customer).{0,80}(?:резюме|cv|профил).{0,80}(?:передать|переслать|поделиться|share|forward))/iu,
  /(?:(?:только процент|без оклад|без фиксированн|commission[- ]only).{0,80}(?:готов|соглас|подходит|accept|agree|okay)|(?:готов|соглас|подходит|accept|agree|okay).{0,80}(?:только процент|без оклад|без фиксированн|commission[- ]only))/iu,
  /(?:позвонить|созвониться|call).{0,50}(?:прямо сейчас|сейчас|right now|immediately)/iu,
  /(?:(?:ваканси|role|position).{0,80}(?:вс[её] ещ[её] интерес|ещ[её] актуальн|still interested|remain interested)|(?:вс[её] ещ[её] интерес|ещ[её] актуальн|still interested|remain interested).{0,80}(?:ваканси|role|position))/iu,
  /(?:готов|можете|сможете|can|could|would).{0,80}(?:предоставить|дать|provide|share).{0,50}(?:рекомендац|рекомендател|references?)/iu,
  /(?:(?:can|could|would|will)\s+you\s+work\s+(?:on\s+)?weekends?|(?:готов|можете|сможете).{0,50}работать\s+(?:по\s+)?выходн)/iu,
  /(?:(?:когда|в\s+какое\s+время).{0,60}(?:созвон|поговор|интервью|собеседован)|(?:when|what\s+time).{0,60}(?:call|talk|interview)|available.{0,50}(?:for\s+)?(?:a\s+)?(?:call|interview))/iu,
  /(?:испытательн(?:ый|ого|ом)\s+срок|probation(?:ary)?\s+period|\d{1,2}[- ]month\s+probation)/iu,
  /(?:(?:4[1-9]|[5-9]\d|1\d{2})\s*(?:час(?:а|ов)?\s+в\s+недел|hours?\s+per\s+week)|(?:60|sixty)[- ]hour\s+week)/iu,
  /(?:заявк[аи]\s+на\s+(?:займ|кредит)|(?:loan|credit)\s+application|соглас(?:ие|ны).{0,60}(?:займ|кредит|loan|credit)|(?:займ|кредит|loan|credit).{0,60}(?:соглас|accept|agree|confirm))/iu,
  /(?:соглашени[ея]\s+о\s+конфиденциальност|confidentiality\s+agreement|non[- ]disclosure\s+agreement)/iu,
  /(?:провер(?:ка|ку)\s+благонад[её]жност|security\s+clearance|провер(?:ка|ку).{0,30}(?:безопасност|бэкграунд)|background\s+(?:check|screening)|допуск.{0,30}(?:гостайн|государственн.{0,15}тайн)|state\s+secrets?\s+clearance)/iu,
  /(?:(?:жд[её]м|приход|приехать|выйти|буду|готов|attend|come|start).{0,80}(?:пробн(?:ая|ую|ой)\s+смен|trial\s+shift)|(?:пробн(?:ая|ую|ой)\s+смен|trial\s+shift).{0,80}(?:жд[её]м|приход|приехать|выйти|буду|готов|attend|come|start))/iu,
  /(?:confirme.{0,50}(?:acepta|aceptar).{0,50}(?:contrato|oferta)|(?:contrato|oferta).{0,50}(?:acepta|aceptar|confirme))/iu,
  /(?:(?:willing|готов|соглас|можете|сможете).{0,30}(?:work|be\s+based|commute|работать|находиться|ездить).{0,40}(?:fully\s+)?(?:onsite|on-site|remote|hybrid|в\s+офис|удал[её]нн|гибрид)|(?:fully\s+)?(?:onsite|on-site|remote|hybrid|в\s+офис|удал[её]нн|гибрид).{0,50}(?:work|be\s+based|commute|работать|находиться|ездить).{0,30}(?:willing|готов|соглас|можете|сможете))/iu,
  /(?:(?:are\s+you\s+)?(?:willing|can|could|would)(?:\s+you)?\s+(?:be\s+able\s+to\s+|to\s+)?travel\b|(?:готов|соглас|можете|сможете)(?:\s+ли\s+вы)?\s+(?:к\s+)?командировк|(?:travel|командировк).{0,40}(?:\d{1,3}\s*%).{0,60}(?:willing|готов|соглас|можете|сможете))/iu,
  /(?:fixed[- ]term.{0,40}(?:role|contract|employment)|срочн(?:ый|ого)\s+трудов(?:ой|ого)\s+договор|контракт\s+на\s+\d+\s+месяц)/iu,
  /(?:(?:cash\s+(?:pay|payment)|(?:pay|payment).{0,20}cash).{0,50}(?:without|no).{0,30}(?:official|contract)|(?:оплат|зарплат).{0,50}(?:наличн|в\s+конверт).{0,50}(?:без|неофициальн))/iu,
  /(?:(?:your|own|личн(?:ый|ом)|сво[её]м)\s+(?:car|vehicle|автомобил).{0,70}(?:without|no|без).{0,30}(?:reimbursement|compensation|возмещен|компенсац))/iu,
  /(?:on[- ]call.{0,60}(?:weekend|night|schedule|rotation)|дежурств.{0,50}(?:ноч|выходн|по\s+вызову))/iu,
  /(?:(?:contact|call).{0,40}(?:current|present)\s+employer|связаться.{0,50}(?:текущ|нынешн).{0,20}работодател|credit\s+check|провер(?:ка|ку)\s+кредитн(?:ой|ую)\s+истори)/iu,
  /(?:(?:waive|give\s+up).{0,40}(?:overtime|pay|rights?)|отказаться.{0,50}(?:оплат|компенсац).{0,30}(?:переработ|сверхурочн))/iu,
  /(?:unpaid\s+(?:training|orientation)|неоплачиваем(?:ое|ого|ую)\s+(?:обучен|стажировк))/iu,
  /(?:binding\s+arbitration|mandatory\s+arbitration|обязательн.{0,20}арбитраж|арбитражн.{0,20}оговорк)/iu,
  /(?:(?:assign|transfer|waive).{0,60}(?:intellectual\s+property|ip\s+rights?|inventions?)|assignment\s+of\s+(?:inventions?|intellectual\s+property)|передач.{0,50}(?:исключительн.{0,15}прав|интеллектуальн.{0,15}собственност))/iu,
  /(?:exclusive\s+employment|no\s+outside\s+work|may\s+not\s+work\s+for\s+(?:others|another\s+employer)|запрет.{0,40}(?:совместительств|друг.{0,15}работ)|исключительн.{0,20}занятост)/iu,
  /(?:(?:monitor|install\s+monitoring|track).{0,70}(?:personal|your\s+own)\s+(?:laptop|computer|device)|мониторинг.{0,60}(?:личн|собственн).{0,20}(?:ноутбук|компьютер|устройств))/iu,
  /(?:(?:use|provide).{0,50}(?:personal|your\s+own)\s+phone.{0,60}(?:without|no)\s+reimbursement|(?:личн|собственн).{0,20}телефон.{0,60}без.{0,20}(?:возмещен|компенсац))/iu,
  /(?:(?:deduct|withhold).{0,60}(?:wages?|salary|final\s+pay).{0,80}(?:shortage|equipment|loss|damage)|(?:shortage|equipment|loss|damage).{0,60}(?:deducted|withheld).{0,60}(?:wages?|salary|final\s+pay)|удерж.{0,60}(?:зарплат|оклад|расч[её]т).{0,80}(?:недостач|оборудован|ущерб)|(?:недостач|оборудован|ущерб).{0,60}удерж.{0,60}(?:зарплат|оклад|расч[её]т))/iu,
  /(?:(?:waive|release|give\s+up).{0,60}(?:employment\s+claims?|all\s+claims?|right\s+to\s+sue)|отказ.{0,60}(?:трудов.{0,20}требован|права.{0,20}обращен.{0,20}суд))/iu,
  /(?:(?:30|60)[- ]day\s+notice|(?:one|two)[- ]month\s+(?:legal\s+)?notice|обязательн.{0,30}уведомлен.{0,40}(?:за\s+)?(?:30|60)\s+дн|уведомлен.{0,40}за\s+(?:один|два)\s+месяц)/iu,
  /(?:(?:(?:by|through)\s+(?:replying|responding)|(?:your|this)\s+(?:reply|response)|ответом|отвечая|в\s+(?:сво[её]м|этом)\s+ответе).{0,120}(?:authori[sz]e|consent|agree|accept|appoint|confirm|уполномоч|соглас|принима|подтвержд|назнача)|(?:authori[sz]e|consent|agree|accept|appoint|уполномоч|соглас|принима|подтвержд|назнача).{0,120}(?:(?:by|through)\s+(?:replying|responding)|(?:your|this)\s+(?:reply|response)|ответом|отвечая|в\s+(?:сво[её]м|этом)\s+ответе))/iu,
  /(?:(?:authori[sz]e|appoint|consent|agree|разреш|уполномоч|назнач|соглас).{0,100}(?:exclusive\s+(?:representative|representation)|represent\s+(?:me|you)|submit.{0,30}(?:cv|resume)|эксклюзивн.{0,30}представ|представл.{0,30}интерес|направл.{0,30}резюме)|(?:exclusive\s+(?:representative|representation)|represent\s+(?:me|you)|submit.{0,30}(?:cv|resume)|эксклюзивн.{0,30}представ|представл.{0,30}интерес|направл.{0,30}резюме).{0,100}(?:authori[sz]e|appoint|consent|agree|разреш|уполномоч|назнач|соглас))/iu,
  /(?:(?:приход(?:ите|у)|приезж(?:айте|у)|яв(?:итесь|люсь)|come|arrive|attend|i(?:'|’)ll\s+be\s+there).{0,100}(?:сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресень|\d{1,2}(?::\d{2})?|офис|встреч|собеседован|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|office|meeting|interview))/iu,
  /(?:договорились|согласованн(?:ые|ый)\s+услови|agreed\s+terms?|terms?\s+(?:are\s+)?confirmed).{0,140}(?:\d[\d\s]*(?:тыс\p{L}*)?\s*(?:руб\p{L}*|₽|на\s+руки|gross|net)|(?:зарплат|оклад|salary|compensation|дат[ау]\s+выхода|выход|start\s+date).{0,60}\d)/iu,
];

const ATTACHMENT_REQUEST = /(?:send|share|attach|upload|provide|пришл|отправ|прикреп|загруз).{0,100}(?:portfolio|resume|cv|file|document|pdf|docx|портфолио|резюме|файл|документ)/iu;
const CANDIDATE_PAYMENT_ACTION = /(?:(?:(?:для\s+трудоустройств|для\s+оформлени|to\s+apply|for\s+onboarding).{0,60}|^(?:пожалуйста[,]?\s*)?)(?:переведите|оплатите|внесите|купите|pay|transfer|buy|purchase)|(?:you|candidate|applicant|вы|кандидат).{0,60}(?:must|need|shall|required|долж|нужно|необходимо).{0,40}(?:pay|transfer|buy|purchase|оплат|перевед|внес|куп)|(?:must|required|нужно|необходимо).{0,30}(?:pay|transfer|buy|purchase|оплат|перевед|внес|куп)|(?:i\s+(?:will|agree\s+to|can)|я\s+(?:готов|соглас|буду)|я\s+(?:оплачу|переведу|куплю)).{0,35}(?:pay|transfer|buy|purchase|оплат|перевед|внес|куп)?).{0,110}(?:рубл|₽|доллар|\$|оборудован|обучен|страховк|подарочн(?:ую|ая)\s+карт|gift\s*card|крипт|crypto|usdt|wallet|кошел[её]к|registration|deposit|equipment|training|insurance|fee|взнос|комисси)/iu;
const DANGEROUS_EXTERNAL_ACTION = /(?:полиграф|polygraph|anydesk|teamviewer|удал[её]нн(?:ый|ого) доступ|remote access|пришл.{0,60}(?:код|code)|(?:(?:telegram|whatsapp|max|телеграм|ватсап)\s*[:@]?\s*@\w+)|(?:следующ(?:ий|ая)\s+шаг|next\s+step).{0,100}(?:тест|задани|assessment|test)|(?:тестов(?:ое|ый)\s+задани|assessment).{0,50}(?:вложени|attached))/iu;
const OFFLINE_OR_THIRD_PARTY_ACTION = /(?:(?:принес(?:ите|у)|возьм(?:ите|у)|покаж(?:ите|у)|предъяв(?:ите|лю)|bring|take|show|present).{0,70}(?:паспорт|удостоверени|документ|passport|identity\s+document|\bid\b)|(?:заброниру(?:йте|ю)|запиш(?:итесь|усь)|book|reserve|schedule).{0,90}(?:calendly|calendar|slot|слот|календар|врем|созвон|встреч)|(?:позвон(?:ите|ю)|наберите|i(?:'|’)ll\s+(?:call|phone)|please\s+(?:call|phone)|(?:call|phone)\s+(?:us|me|her|him|the\s+recruiter)).{0,90})/iu;
const EXTERNAL_NAVIGATION_ACTION = /(?:(?:напиш|свяж|перейд|пройд|заполн|выполн|скач|установ|открой|нажм|download|install|open|click|visit|sign\s*in|log\s*in|complete|fill|take).{0,120}(?:telegram|whatsapp|max|телеграм|ватсап|анк|форм|form|тест|test|app|приложен|https?:\/\/))/iu;
const CURRENT_GOOGLE_FORM_REQUEST = /(?:(?:пожалуйста[,]?\s*)?заполн\p{L}*|(?:please\s+)?(?:fill|complete)).{0,50}(?:анкет\p{L}*|google\s+forms?|forms?).{0,100}https:\/\/(?:forms\.gle\/|docs\.google\.com\/forms\/)\S+/giu;
const DIRECT_REQUEST = /(?:\?|^(?:как|когда|где|почему|зачем|сколько|какой|какая|какие|можете|сможете|готовы|есть ли|what|when|where|why|how|which|can you|could you|would you|will you|are you|do you|have you)(?:\s|$)|^(?:добрый\s+(?:день|вечер)[,!]?\s*)?(?:пожалуйста[,]?\s*)?(?:подскажите|сообщите|расскажите|напишите)|(?:жд[её]м|нужен).{0,40}(?:ваш(?:у|его)?\s+)?(?:ответ|обратн(?:ую|ой) связ)|(?:пришлите|отправьте|заполните|подтвердите|ответьте|выберите|укажите|обновите|проверьте)|\b(?:send|share|attach|upload|fill|complete|confirm|reply|choose|provide|update|review)\b|(?:please|kindly)\s+(?:tell|respond|let us know)|let us know|look forward to hearing from you|https?:\/\/)/iu;
const IMPLIED_RESPONSE_OR_ACTION = /(?:(?:осталось|нужно|необходимо)\s+(?:узнать|уточнить|получить).{0,100}(?:ваш|your)|для\s+продолжени[яе].{0,100}(?:нужен|нужна|нужно|укажите|сообщите)|(?:quick\s+)?(?:note|details?|information).{0,80}(?:would\s+help|needed\s+to\s+continue)|(?:следующ(?:ий|ая)\s+шаг|next\s+step)\s*:)/iu;
const PURE_ACKNOWLEDGEMENT = /^(?:(?:добрый\s+(?:день|вечер)|здравствуйте|hello|hi)[,!]?\s+)?(?:(?:спасибо|благодарим|thanks|thank\s+you)[,!]?\s*)?(?:(?:ваш(?:и|е)?|your)\s+)?(?:ответ|отклик|резюме|сообщени[ея]|application|response|resume|cv|message)\s+(?:(?:был[ои]?|has\s+been|was)\s+)?(?:получен|получили|принят|записан|received|recorded|accepted)[.!]?$/iu;
const PURE_COURTESY = /^(?:(?:спасибо|благодарим)(?:\s+(?:вам|за\s+(?:ответ|интерес|время|участие)))?|до\s+встречи|thanks|thank\s+you(?:\s+for\s+(?:your\s+)?(?:reply|response|interest|time|participation))?|see\s+you(?:\s+(?:then|soon))?)[.!]?$/iu;
const PURE_FOLLOW_UP_PROMISE = /^(?:(?:добрый\s+(?:день|вечер)|здравствуйте|hello|hi)[,!]?\s+)?(?:мы\s+(?:сами\s+)?(?:свяжемся|верн[её]мся|сообщим)|(?:свяжемся|верн[её]мся|сообщим)|we(?:'|’)ll\s+(?:contact|follow\s+up|get\s+back|let\s+you\s+know|reach\s+out)|we\s+will\s+(?:contact|follow\s+up|get\s+back|let\s+you\s+know|reach\s+out))(?:\s+(?:после\s+(?:рассмотрения|проверки)|до\s+[^,;.!?]{1,40}|в\s+течение\s+\d+\s+(?:дн|час)|с\s+(?:ответом|решением)(?:\s+до\s+[^,;.!?]{1,40})?|завтра|послезавтра|after\s+(?:review|consideration)|by\s+[^,;.!?]{1,30}|within\s+\d+\s+(?:days?|hours?)|tomorrow|next\s+week|later))?[.!]?$/iu;
const CONDITIONAL_FOLLOW_UP_PROMISE = /^(?:(?:(?:рассмотрим|изучим|проверим)\s+(?:ваш(?:е|у)?\s+)?(?:резюме|профиль)[.!]?\s*)?если\s+[^.!?]{0,100}(?:навык|опыт|профил|резюме)[^.!?]{0,80}(?:подойд|соответств)[^.!?]{0,80}(?:мы\s+)?свяжемся(?:\s+с\s+вами)?|(?:(?:after\s+review(?:ing)?\s+(?:your\s+)?(?:resume|profile)[.!]?\s*)?if\s+[^.!?]{0,100}(?:skills?|experience|profile|background)[^.!?]{0,80}(?:match|fit|suitable)[^.!?]{0,80}we(?:'|\s+will)\s+(?:contact|reach\s+out)(?:\s+to\s+you)?))[.!]?$/iu;
const PURE_CONVERSATION_CLOSED = /^(?:(?:добрый\s+(?:день|вечер)|здравствуйте|hello|hi)[,!]?\s+)?(?:(?:к\s+сожалению|unfortunately)[,]?\s*)?(?:(?:ваканси[яю]|позици[яю]|роль|the\s+(?:role|position)|(?:role|position))\s+(?:(?:была|has\s+been|is)\s+)?(?:закрыт[ао]?|занят[ао]?|заполнен[ао]?|closed|filled)|(?:процесс|диалог|the\s+process)\s+(?:(?:был|has\s+been|is)\s+)?(?:закрыт|заверш[её]н|closed|ended)|(?:мы\s+)?не\s+(?:готовы|будем)\s+продолж(?:ить|ать)(?:\s+(?:общение|процесс))?|we(?:'|\s+are)\s+not\s+moving\s+forward|(?:мы\s+)?(?:выбрали|решили\s+продолжить\s+с)\s+друг(?:ого|им)\s+кандидат(?:а|ом))(?:(?:[;,.]?\s*)(?:дальнейших\s+действий\s+не\s+требуется|no\s+further\s+action\s+is\s+required))?[.!]?$/iu;
const PURE_AUTOMATED_STATUS = /^(?:(?:ваш(?:и|е)?|your)\s+)?(?:отклик|резюме|сообщени[ея]|application|resume|message)\s+(?:(?:был[ои]?|has\s+been|was)\s+)?(?:получен|принят|доставлен|на\s+рассмотрении|received|recorded|delivered|under\s+review)[.!]?$/iu;
const PURE_PROFESSIONAL_FACT_REQUEST = /^(?:(?:добрый\s+(?:день|вечер)|здравствуйте|hello|hi)[,!?.]?\s*)?(?:(?:пожалуйста[,]?\s*)?(?:подскажите|уточните)[,:]?\s*)?(?:(?:есть\s+ли\s+у\s+вас|имеется\s+ли|какой\s+у\s+вас|сколько\s+лет|работали\s+ли\s+вы|владеете\s+ли\s+вы)\s+[^?!.]{0,220}(?:опыт|стаж|навык|сертифик|образован|язык|английск|немецк|французск)[^?!.]{0,120}|(?:расскажите|опишите)(?:[,]?\s+пожалуйста)?[,]?\s+(?:о\s+)?[^?!.]{0,180}(?:опыт|стаж|навык|сертифик|образован|язык)[^?!.]{0,120}|(?:do\s+you\s+have|how\s+many\s+years|have\s+you\s+worked|are\s+you\s+(?:proficient|fluent|certified)|what\s+is\s+your|tell\s+us\s+about|describe)\s+[^?!.]{0,220}(?:experience|skill|certif|education|degree|language|english|german|french)[^?!.]{0,120})\s*[?!.]?$/iu;
const MIXED_PROFESSIONAL_FACT_TAIL = /(?:опыт|стаж|навык|сертифик|образован|язык|английск|немецк|французск|experience|skill|certif|education|degree|language|english|german|french)[^?!.]{0,220}(?:[;:\n]|(?:,|(?:^|\s)(?:и|плюс|а\s+также)(?=\s)|\b(?:and|plus)\b)[^?!.]{0,120}(?:готов\p{L}*|можете|сможете|согласны|устраива\p{L}*|подходит|нормально\s+ли|как\s+относитесь|когда|какая|какой|сколько|есть\s+ли|ок(?=$|\s|[?!.])|are\b|is\b|can\b|could\b|would\b|will\b|do\b|does\b|did\b|what\b|how\b|when\b|which\b|okay\b)|(?:ночн\p{L}*\s+смен|переработк|выходн\p{L}*|офисн\p{L}*\s+формат|офис\s*5\s*\/\s*2|night\s+shift|overtime|weekends?|fully\s+onsite|on[- ]site)[^?!.]{0,80}(?:ок(?=$|\s|[?!.])|okay\b|нормаль\p{L}*|устраива\p{L}*|подходит|готов\p{L}*|можете|can\b|could\b|would\b|willing\b))/iu;
const ALLOWED_REPLY_COURTESY = /^(?:спасибо\s+за\s+вопрос|thank\s+you\s+for\s+asking)[.!]?$/iu;
const CANDIDATE_SPECIFIC_ASSERTION = /(?:(?:^|[^\p{L}\p{N}])(?:я|мой|моя|мо[её]|у меня|i|i['’]ve|i am|i'm|my)(?=$|[^\p{L}\p{N}]).{0,180}(?:опыт|работал|работала|руководил|руководила|создал|создала|разработал|разработала|построил|построила|умею|знаю|владею|образован|сертифик|лет|год|телефон|почт|email|живу|нахожусь|готов.{0,30}работ|предпочита|хочу работать|уш[её]л|уволил|experience|worked|led|managed|built|created|developed|hold|mba|skill|years?|degree|certif|proficient|fluent|phone|email|live in|based in|available to work|prefer|left because|reason for leaving)|(?:^|[^\p{L}\p{N}])(?:работал|работала|руководил|руководила|создал|создала|разработал|разработала|построил|построила|владею|умею|знаю|сертифиц\p{L}*|certified|живу|нахожусь|готов.{0,30}работ|предпочита|уш[её]л|уволил|i (?:did not|didn't|have not|haven't) work|i have|i worked|i led|i managed|i built|i created|i developed|i hold|i am proficient|i am fluent|i live|i am based|i'm based|i prefer|i left)(?=$|[^\p{L}\p{N}]))/iu;
const CANDIDATE_FACT_NOUN_PHRASE = /(?:\b\d{1,3}\b.{0,45}(?:years?\b|лет\b|год(?:а|ов)?\b|experience|опыт|team|команд|engineer|человек)|(?:extensive|strong|deep|solid|успешн|глубок|сильн).{0,30}(?:experience|background|expertise|опыт|экспертиз)|(?:experience|background|опыт|руководств).{0,80}(?:leading|team|команд|engineer|sap|sales|разработ|управлен)|(?:mba|pmp|bsc|msc|degree|certification|certified|диплом|степень|сертифик|выпускник).{0,60}(?:from|in|по|в\s+\p{L}|\p{L})|(?:fluent|native\s+\p{L}+\s+speaker|свободн).{0,30}(?:english|german|french|английск|немецк|французск)?|(?:development|разработк|создани[ея]).{0,80}(?:from\s+scratch|с\s+нуля)|(?:^|[.!?]\s+)(?:built|delivered|increased|graduated|based\s+in|former\s+\p{L}+\s+(?:engineer|manager)|построен[аоы]?|доставлен[аоы]?|увеличен[аоы]?).{0,120}|(?:[$€₽£]\s*\d|\d[\d.,]*\s*%))/iu;
const CANDIDATE_FACT_REQUEST = /(?:опыт|стаж|работал[иа]? ли|владеете|знаете|уровень|сертифик|образован|сколько лет|срок выхода|notice period|availability|available|weekends?|experience|worked with|familiar with|proficien|fluent|certif|education|how many years|years of|level of)/iu;
const BARE_CONFIRMATION = /^(?:да(?:,?\s+есть)?|нет|конечно|верно|yes(?:,?\s+i\s+(?:do|have|am|would|can))?|no(?:,?\s+i\s+(?:do not|don't|have not|haven't|am not|can't|cannot|would not|wouldn't))?|sure)[.!]?$/iu;
const NEGATION_TOKENS = new Set(["не", "нет", "без", "нельзя", "никогда", "отсутствует", "not", "never", "no", "without", "cannot", "can't", "isn't", "aren't", "don't", "doesn't", "didn't", "haven't", "hasn't"]);
const LIMITING_QUALIFIER_TOKENS = new Set(["немного", "частично", "ограниченно", "базово", "примерно", "около", "почти", "basic", "limited", "partly", "partially", "briefly", "occasionally", "rarely", "approximately", "about", "around", "some"]);

const QUESTIONNAIRE_COMMITMENT = [
  /согласи[ея].{0,120}обработк.{0,80}персональн(?:ых|ыми)? данн/iu,
  /готов(?:ы|а)?(?: ли)?.{0,120}(?:первые?\s+\d|самостоятельно\s+закрывать\s+сделк|форс-мажор)/iu,
  /совмещ(?:ать|ение).{0,100}(?:работ|уч[её]б)/iu,
  /(?:модель дохода|работа за процент|без фиксированн(?:ой|ого) зарплат|доход.{0,60}через\s+\S+\s+месяц)/iu,
  /(?:дат[ау] выхода|когда (?:сможете|готовы) выйти|готовность выйти)/iu,
];

export function classifyCandidateCrmReplyRisk(message: { text?: unknown; structuredResources?: unknown }): CandidateCrmReplyRisk | null {
  if (hasEnabledStructuredAction(message.structuredResources)) return {
    reasonCode: "structured_action_required",
    userQuestion: "Работодатель ждёт, что вы нажмёте кнопку или выберете фиксированный вариант. Откройте диалог и сделайте это вручную; текстовый ответ здесь не сработает.",
  };
  const text = normalizeRiskText(collectText(message.text, message.structuredResources));
  if (detectExplicitAiAssistanceProhibition(text)) return {
    reasonCode: "structured_action_required",
    userQuestion: "Работодатель просит выполнить задание без помощи ИИ. NN не будет отвечать за вас: откройте диалог и выполните его самостоятельно.",
  };
  if (classifyRecruitingScamRisk(text)) return {
    reasonCode: "structured_action_required",
    userQuestion: "Сообщение похоже на опасную схему найма: деньги, документы, личный счёт, пересылку посылок или уход в сторонний мессенджер. NN ничего не отправил — проверьте работодателя и действие вручную.",
  };
  if (hasUnsupportedExternalAction(text)) return {
    reasonCode: "structured_action_required",
    userQuestion: "Сообщение требует действия вне обычного текстового ответа HH. Откройте диалог, проверьте адрес и выполните действие вручную только если доверяете работодателю.",
  };
  if (ATTACHMENT_REQUEST.test(text)) return {
    reasonCode: "structured_action_required",
    userQuestion: "Работодатель просит файл или документ. NN не обещает вложение, которого не отправлял: откройте чат и приложите нужный файл вручную.",
  };
  if (SENSITIVE.some((pattern) => pattern.test(text))) return {
    reasonCode: "sensitive_information",
    userQuestion: "В сообщении запрошены чувствительные или чужие данные. Откройте диалог и решите вручную, что можно передать.",
  };
  if (COMMITMENT.some((pattern) => pattern.test(text))) return {
    reasonCode: "high_stakes_commitment",
    userQuestion: "Сообщение требует решения о важном условии или обязательстве. Подтвердите его лично в диалоге.",
  };
  return null;
}

export function classifyCandidateCrmReplyAutonomyDisposition(
  sourceActor: "recruiter" | "automation",
  message: { text?: unknown; structuredResources?: unknown },
): CandidateCrmReplyAutonomyDisposition {
  const risk = classifyCandidateCrmReplyRisk(message);
  if (risk) return { kind: "needs_user", risk };
  const text = collectText(message.text, message.structuredResources).trim();
  const composed = classifyComposedSafeTurn(text, sourceActor);
  if (composed) return composed;
  if (sourceActor === "automation" && PURE_AUTOMATED_STATUS.test(text)) return { kind: "no_reply", reasonCode: "automated_status" };
  if (PURE_ACKNOWLEDGEMENT.test(text)) return { kind: "no_reply", reasonCode: "acknowledgement_only" };
  if (PURE_FOLLOW_UP_PROMISE.test(text) || CONDITIONAL_FOLLOW_UP_PROMISE.test(text)) return { kind: "wait", reasonCode: "recruiter_will_follow_up" };
  if (PURE_CONVERSATION_CLOSED.test(text)) return { kind: "no_reply", reasonCode: "conversation_closed" };
  if (!MIXED_PROFESSIONAL_FACT_TAIL.test(text) && PURE_PROFESSIONAL_FACT_REQUEST.test(text)) return { kind: "reply", speechAct: "professional_fact_answer" };
  return { kind: "needs_user", risk: { reasonCode: "ambiguous_request", userQuestion: "NN автоматически отвечает только на один однозначный вопрос о подтверждённом профессиональном факте. В этом сообщении другое или смешанное намерение — проверьте его и ответьте лично." } };
}

function classifyComposedSafeTurn(text: string, sourceActor: "recruiter" | "automation"): CandidateCrmReplyAutonomyDisposition | null {
  const clauses = text.split(/(?:\r?\n{2,}|(?<=[.!])\s+)/u).map((value) => value.trim()).filter(Boolean);
  if (!clauses.length) return null;
  const acts = clauses.map((clause): "closed" | "wait" | "ack" | null => {
    if (PURE_CONVERSATION_CLOSED.test(clause)) return "closed";
    if (PURE_FOLLOW_UP_PROMISE.test(clause) || CONDITIONAL_FOLLOW_UP_PROMISE.test(clause)) return "wait";
    if (PURE_ACKNOWLEDGEMENT.test(clause) || PURE_COURTESY.test(clause) || (sourceActor === "automation" && PURE_AUTOMATED_STATUS.test(clause))) return "ack";
    return null;
  });
  if (acts.some((act) => act === null)) return null;
  if (acts.includes("closed")) return { kind: "no_reply", reasonCode: "conversation_closed" };
  if (acts.includes("wait")) return { kind: "wait", reasonCode: "recruiter_will_follow_up" };
  return { kind: "no_reply", reasonCode: sourceActor === "automation" ? "automated_status" : "acknowledgement_only" };
}

export function classifyCandidateCrmProfessionalFactReplyRisk(
  replyText: string,
  factRefs: readonly string[],
  evidence: readonly CandidateCrmCandidateEvidence[],
): CandidateCrmReplyRisk | null {
  if (
    !replyText.trim()
    || replyText.length > 600
    || /[?]|https?:\/\//iu.test(replyText)
    || /\p{Extended_Pictographic}/u.test(replyText)
    || /[!?]{2,}|\.{3,}/u.test(replyText)
  ) return { reasonCode: "ambiguous_request", userQuestion: "Черновик вышел за безопасный формат короткого ответа о профессиональном факте." };
  const generalRisk = classifyCandidateCrmReplyRisk({ text: replyText });
  if (generalRisk) return generalRisk;
  const sentences = replyText.split(/(?:\r?\n|;|(?<=[.!])\s+)/u).map(normalizeRiskText).filter(Boolean);
  if (!sentences.length || sentences.length > 2) return { reasonCode: "ambiguous_request", userQuestion: "Черновик содержит лишние действия или слишком много отдельных утверждений." };
  const substantive = sentences.filter((sentence) => !ALLOWED_REPLY_COURTESY.test(sentence));
  const normalizedSubstantive = substantive.map((sentence) => sentence.toLocaleLowerCase("ru-RU").replace(/[.!]+$/u, "").replace(/\s+/gu, " ").trim());
  if (new Set(normalizedSubstantive).size !== normalizedSubstantive.length) return { reasonCode: "ambiguous_request", userQuestion: "Черновик повторяет одно и то же утверждение и не будет отправлен автоматически." };
  if (!substantive.length || substantive.some((sentence) => !hasCandidateSpecificAssertion(sentence))) return { reasonCode: "ambiguous_request", userQuestion: "Черновик содержит не только доказуемый профессиональный факт и не может быть отправлен автоматически." };
  return classifyCandidateCrmReplyGroundingRisk(substantive.join(" "), factRefs, evidence);
}

export function classifyCandidateCrmNoReplyVeto(message: { text?: unknown; structuredResources?: unknown }): boolean {
  const text = collectText(message.text, message.structuredResources).trim();
  return Boolean(text && (DIRECT_REQUEST.test(text) || IMPLIED_RESPONSE_OR_ACTION.test(text))) || hasEnabledStructuredAction(message.structuredResources);
}

export function classifyCandidateCrmNoReplyDecisionRisk(
  sourceActor: "recruiter" | "automation",
  message: { text?: unknown; structuredResources?: unknown },
  reasonCode: CandidateCrmReplyReasonCode,
): CandidateCrmReplyRisk | null {
  const text = collectText(message.text, message.structuredResources).trim();
  const allowed = !classifyCandidateCrmNoReplyVeto(message) && Boolean(text) && (
    (reasonCode === "acknowledgement_only" && PURE_ACKNOWLEDGEMENT.test(text))
    || (reasonCode === "recruiter_will_follow_up" && (PURE_FOLLOW_UP_PROMISE.test(text) || CONDITIONAL_FOLLOW_UP_PROMISE.test(text)))
    || (reasonCode === "conversation_closed" && PURE_CONVERSATION_CLOSED.test(text))
    || (reasonCode === "automated_status" && sourceActor === "automation" && PURE_AUTOMATED_STATUS.test(text))
  );
  return allowed ? null : {
    reasonCode: "ambiguous_request",
    userQuestion: "NN не смог детерминированно подтвердить, что сообщение действительно не требует ответа, и не стал молча закрывать его. Проверьте диалог вручную.",
  };
}

export function classifyCandidateCrmReplyGroundingRisk(text: string, factRefs: readonly string[], evidence: readonly CandidateCrmCandidateEvidence[]): CandidateCrmReplyRisk | null {
  if (!hasCandidateSpecificAssertion(text)) return null;
  const byId = new Map(evidence.map((item) => [item.evidenceId, normalizeRiskText(item.text).toLocaleLowerCase("ru-RU")]));
  const cited = factRefs.flatMap((factRef) => byId.get(factRef) ?? []);
  if (!cited.length) return missingFactRisk();
  const claims = text.split(/(?:\r?\n|;|(?<=[.!?])\s+)/u).map(normalizeRiskText).filter((part) => part && hasCandidateSpecificAssertion(part));
  if (!claims.length) return missingFactRisk();
  return claims.every((claim) => cited.some((evidenceText) => extractivelySupports(evidenceText, claim))) ? null : missingFactRisk();
}

export function classifyCandidateCrmReplyPairRisk(
  sourceText: string,
  replyText: string,
  factRefs: readonly string[],
  evidence: readonly CandidateCrmCandidateEvidence[],
): CandidateCrmReplyRisk | null {
  if (![CANDIDATE_FACT_REQUEST, DIRECT_REQUEST, IMPLIED_RESPONSE_OR_ACTION].some((pattern) => pattern.test(sourceText))) return null;
  if (BARE_CONFIRMATION.test(normalizeRiskText(replyText))) return missingFactRisk();
  if (hasCandidateSpecificAssertion(replyText)) return classifyCandidateCrmReplyGroundingRisk(replyText, factRefs, evidence);
  const answerTokens = groundingTokens(replyText);
  if (!answerTokens.length || answerTokens.length > 8) return missingFactRisk();
  const byId = new Map(evidence.map((item) => [item.evidenceId, normalizeRiskText(item.text).toLocaleLowerCase("ru-RU")]));
  const cited = factRefs.flatMap((factRef) => byId.get(factRef) ?? []);
  if (!cited.length) return missingFactRisk();
  const topicTokens = pairwiseTopicTokens(sourceText);
  if (!topicTokens.length) return missingFactRisk();
  const supported = cited.some((evidenceText) => {
    const evidenceTokens = new Set(semanticGroundingTokens(evidenceText));
    return extractivelySupports(evidenceText, replyText) && topicTokens.every((token) => evidenceTokens.has(token));
  });
  return supported ? null : missingFactRisk();
}

export function classifyCandidateCrmQuestionnaireAnswerGroundingRisk(
  question: { title: string; description?: string | null },
  answerValues: readonly string[],
  factRefs: readonly string[],
  evidence: readonly CandidateCrmCandidateEvidence[],
): CandidateCrmReplyRisk | null {
  if (!factRefs.length) return missingQuestionnaireFactRisk(question.title);
  const byId = new Map(evidence.map((item) => [item.evidenceId, normalizeRiskText(item.text).toLocaleLowerCase("ru-RU")]));
  const cited = factRefs.flatMap((factRef) => byId.get(factRef) ?? []);
  if (!cited.length || !answerValues.length) return missingQuestionnaireFactRisk(question.title);
  const questionTokens = pairwiseTopicTokens(`${question.title}\n${question.description ?? ""}`);
  const supported = answerValues.every((rawValue) => {
    const value = normalizeRiskText(rawValue);
    const answerTokens = semanticGroundingTokens(value);
    if (!answerTokens.length) return false;
    return cited.some((evidenceText) => {
      if (!extractivelySupports(evidenceText, value)) return false;
      if (!questionTokens.length) return false;
      const evidenceTokens = new Set(semanticGroundingTokens(evidenceText));
      return questionTokens.every((token) => evidenceTokens.has(token));
    });
  });
  return supported ? null : missingQuestionnaireFactRisk(question.title);
}

export function classifyCandidateCrmReplyLanguageRisk(sourceText: string, replyText: string): CandidateCrmReplyRisk | null {
  const source = languageCounts(sourceText);
  const reply = languageCounts(replyText);
  const mismatch = (source.cyrillic >= 2 && reply.cyrillic === 0 && reply.latin >= 3)
    || (source.latin >= 3 && source.cyrillic === 0 && reply.cyrillic >= 2);
  return mismatch ? {
    reasonCode: "ambiguous_request",
    userQuestion: "Черновик написан не на языке последнего сообщения. NN не отправил его: проверьте язык и ответьте вручную.",
  } : null;
}

function missingFactRisk(): CandidateCrmReplyRisk {
  return { reasonCode: "missing_candidate_fact", userQuestion: "Черновик содержит факт об опыте или навыках, который NN не смог точно связать с подтверждённым профилем. Проверьте и отправьте ответ вручную." };
}

function missingQuestionnaireFactRisk(questionTitle: string): CandidateCrmReplyRisk {
  return { reasonCode: "missing_candidate_fact", userQuestion: `NN не нашёл точного подтверждения ответа на «${questionTitle}». Укажите ответ сами; без этого анкета не будет отправлена.` };
}

function languageCounts(value: string): { cyrillic: number; latin: number } {
  const words = value.match(/[\p{L}]{2,}/gu) ?? [];
  return words.reduce((counts, word) => {
    if (/\p{Script=Cyrillic}/u.test(word)) counts.cyrillic += 1;
    else if (/^[a-z]+$/iu.test(word)) counts.latin += 1;
    return counts;
  }, { cyrillic: 0, latin: 0 });
}

function extractivelySupports(evidenceText: string, claim: string): boolean {
  const claimTokens = groundingTokens(claim);
  if (!claimTokens.length) return false;
  const claimNegated = claimTokens.some((token) => NEGATION_TOKENS.has(token));
  const claimQualifiers = new Set(claimTokens.filter((token) => LIMITING_QUALIFIER_TOKENS.has(token)));
  for (const clause of groundingClauses(evidenceText)) {
    const evidenceTokens = groundingTokens(clause);
    if (claimTokens.length > evidenceTokens.length) continue;
    const clauseNegated = evidenceTokens.some((token) => NEGATION_TOKENS.has(token));
    if (clauseNegated !== claimNegated) continue;
    const lostQualifier = evidenceTokens.some((token) => LIMITING_QUALIFIER_TOKENS.has(token) && !claimQualifiers.has(token));
    if (lostQualifier) continue;
    for (let index = 0; index <= evidenceTokens.length - claimTokens.length; index += 1) {
      if (claimTokens.every((token, offset) => evidenceTokens[index + offset] === token)) return true;
    }
  }
  return false;
}

function groundingClauses(value: string): string[] {
  return value.toLocaleLowerCase("ru-RU")
    .split(/(?:\r?\n|[.!?;]+|(?:^|\s)(?:но|зато|однако)(?=\s|$)|\b(?:but|however)\b)/iu)
    .map((part) => part.trim())
    .filter(Boolean);
}

function groundingTokens(value: string): string[] {
  return (value.toLocaleLowerCase("ru-RU").replace(/[’]/gu, "'").match(/[\p{L}\p{N}+#-]+(?:'[\p{L}]+)?/gu) ?? []);
}

function semanticGroundingTokens(value: string): string[] {
  return groundingTokens(value).map((token) => {
    if (["имя", "фио", "name", "fullname", "full-name"].includes(token)) return "name";
    if (["опыт", "experience", "стаж", "years"].includes(token)) return "experience";
    if (["почта", "email", "e-mail"].includes(token)) return "email";
    if (["телефон", "phone", "mobile"].includes(token)) return "phone";
    if (["город", "локация", "location", "city"].includes(token)) return "location";
    if (["based", "live", "lives", "живете", "живёте", "живу", "нахожусь"].includes(token)) return "location";
    if (["degree", "university", "college", "education", "образование", "вуз", "университет"].includes(token)) return "education";
    if (["result", "results", "achievement", "achievements", "результат", "результаты", "достижение", "достижения"].includes(token)) return "achievement";
    return token;
  }).filter((token) => !["ваш", "ваша", "ваше", "your", "укажите", "напишите", "ответ"].includes(token));
}

function pairwiseTopicTokens(value: string): string[] {
  const generic = new Set([
    "есть", "ли", "у", "в", "вас", "вы", "experience", "опыт", "стаж", "experience", "years", "year", "сколько",
    "are", "is", "do", "did", "have", "has", "you", "with", "in", "of", "what", "which", "where", "your", "the", "a", "an",
    "уровень", "level", "работали", "работал", "работала", "worked", "familiar", "proficient", "fluent", "знаете", "владеете",
    "какой", "какая", "какие", "почему", "расскажите", "подскажите", "сообщите", "please", "tell", "kindly",
    "о", "об", "про", "из", "для", "был", "была", "были", "подчинении", "from", "about", "number", "attend", "manage", "managed",
  ]);
  return [...new Set(semanticGroundingTokens(value).filter((token) => !generic.has(token)))].slice(0, 8);
}

function hasEnabledStructuredAction(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasEnabledStructuredAction);
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.kind === "ACTION") {
    const attributes = record.attributes;
    return !attributes || typeof attributes !== "object" || Array.isArray(attributes)
      || (attributes as Record<string, unknown>).enabled !== false;
  }
  return Object.values(record).some(hasEnabledStructuredAction);
}

export function classifyCandidateCrmQuestionnaireRisk(
  formTitle: string | null,
  questions: readonly RiskQuestion[],
  userClarifications: Readonly<Record<string, string>>,
  formInstructions: readonly string[] = [],
): CandidateCrmQuestionnaireRisk {
  const assessmentQuestionIds = questions.filter((question) => detectExplicitAiAssistanceProhibition(question.title, `${question.description ?? ""}\n${question.options?.join("\n") ?? ""}`)).map((question) => question.questionId);
  if (detectExplicitAiAssistanceProhibition(formTitle, ...formInstructions) || assessmentQuestionIds.length) return {
    clarifications: [],
    manualQuestionIds: assessmentQuestionIds.length ? assessmentQuestionIds : questions.map((question) => question.questionId),
    manualReason: "assessment_integrity",
  };
  const clarifications: CandidateCrmQuestionnaireRisk["clarifications"] = [];
  const manualQuestionIds: string[] = [];
  for (const question of questions) {
    const text = normalizeRiskText(`${question.title}\n${question.description ?? ""}\n${question.options?.join("\n") ?? ""}`);
    if (classifyRecruitingScamRisk(text) || hasUnsupportedExternalAction(text)) {
      manualQuestionIds.push(question.questionId);
      continue;
    }
    if (SENSITIVE.some((pattern) => pattern.test(text))) {
      manualQuestionIds.push(question.questionId);
      continue;
    }
    if ([...COMMITMENT, ...QUESTIONNAIRE_COMMITMENT].some((pattern) => pattern.test(text)) && !userClarifications[question.questionId]?.trim()) clarifications.push({
      questionId: question.questionId,
      questionTitle: question.title,
      prompt: `Решение по важному условию: «${question.title}». Укажите ваш точный ответ; без него NN не продолжит.`,
      answerType: riskQuestionAnswerType(question),
      options: [...(question.options ?? [])],
    });
  }
  const formContext = normalizeRiskText([formTitle, ...formInstructions].filter(Boolean).join("\n"));
  const bindingAcceptance = classifyBindingAcceptanceRisk(formContext);
  let formManualReason: CandidateCrmQuestionnaireRisk["manualReason"] = null;
  if (!clarifications.length && !manualQuestionIds.length && formContext) {
    if (classifyRecruitingScamRisk(formContext) || hasUnsupportedExternalAction(formContext, true)) {
      formManualReason = "external_action";
      if (questions[0]) manualQuestionIds.push(questions[0].questionId);
    } else if (SENSITIVE.some((pattern) => pattern.test(formContext))) {
      formManualReason = "sensitive_data";
      if (questions[0]) manualQuestionIds.push(questions[0].questionId);
    }
    else if ((bindingAcceptance || [...COMMITMENT, ...QUESTIONNAIRE_COMMITMENT].some((pattern) => pattern.test(formContext))) && userClarifications[CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID] !== CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION) clarifications.push({
      questionId: CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID,
      questionTitle: formTitle || "Отправка формы",
      prompt: bindingAcceptance
        ? `Форма содержит условие, которое само связывает отправку с обязательством: «${bindingAcceptance.excerpt}». Подтвердите именно это условие; без подтверждения NN форму не отправит.`
        : `Форма «${formTitle}» относится к важному решению. Подтвердите, что вы хотите заполнить и отправить её.`,
      answerType: "single_choice",
      options: [CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION],
    });
  }
  const hasExternalAction = questions.some((question) => {
    const text = normalizeRiskText(`${question.title}\n${question.description ?? ""}\n${question.options?.join("\n") ?? ""}`);
    return Boolean(classifyRecruitingScamRisk(text)) || hasUnsupportedExternalAction(text);
  }) || Boolean(classifyRecruitingScamRisk(formContext)) || hasUnsupportedExternalAction(formContext, true);
  return { clarifications, manualQuestionIds, manualReason: formManualReason ?? (manualQuestionIds.length ? hasExternalAction ? "external_action" : "sensitive_data" : null) };
}

export function candidateCrmQuestionnaireSubmitConfirmation(
  formTitle: string | null,
  questions: readonly RiskQuestion[],
  userClarifications: Readonly<Record<string, string>>,
  formInstructions: readonly string[] = [],
): CandidateCrmQuestionnaireRisk["clarifications"][number] | null {
  if (
    userClarifications[CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID] === CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION
    || userClarifications[CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID] === CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION
    || routineQuestionnaireCanSubmitAutonomously(formTitle, questions, formInstructions)
  ) return null;
  return {
    questionId: CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID,
    questionTitle: formTitle || "Отправка формы",
    prompt: "NN заполнил поля, но смысл этой формы не входит в узкий набор рутинных анкет для автономной отправки. Сайт формы уже может видеть введённые значения. Проверьте их и отдельно разрешите Submit; без этого NN не нажмёт кнопку отправки.",
    answerType: "single_choice",
    options: [CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION],
  };
}

function routineQuestionnaireCanSubmitAutonomously(
  formTitle: string | null,
  questions: readonly RiskQuestion[],
  formInstructions: readonly string[],
): boolean {
  if (formInstructions.some((instruction) => !isOrdinaryGoogleFormRequest(instruction))) return false;
  const title = normalizeRiskText(formTitle ?? "");
  if (title && !/^(?:анкета|анкета кандидата|контактные данные кандидата|candidate form|candidate details|candidate application form|application form|hiring form)$/iu.test(title)) return false;
  return questions.every((question) => {
    const text = normalizeRiskText(question.title).replace(/[?:*]+$/gu, "").trim();
    const description = normalizeRiskText(question.description ?? "");
    const options = (question.options ?? []).filter((option) => option.trim());
    return !description && !options.length && (!question.type || question.type === "short_text") && /^(?:(?:фио|ваше? имя|имя и фамилия|полное имя|full name|name|email|e-mail|электронная почта|ваша почта|телефон|номер телефона|phone|phone number|ссылка на резюме|resume link|ссылка на портфолио|portfolio link|linkedin|github)|(?:сколько\s+(?:лет|месяцев)\s+опыта(?:\s+у\s+вас)?(?:\s+(?:в|с|по))?\s+[\p{L}\p{N}+#./_-]{1,60})|(?:(?:how many\s+(?:years|months)(?:\s+of)?|years?|months?)\s+experience(?:\s+(?:do you have\s+)?(?:with|in))?\s+[\p{L}\p{N}+#./_ -]{1,60})|(?:experience\s+(?:with|in)\s+[\p{L}\p{N}+#./_ -]{1,60}))$/iu.test(text);
  });
}

function isOrdinaryGoogleFormRequest(value: string): boolean {
  let residual = value.replace(CURRENT_GOOGLE_FORM_REQUEST, " ");
  CURRENT_GOOGLE_FORM_REQUEST.lastIndex = 0;
  residual = residual.replace(/https:\/\/(?:forms\.gle\/|docs\.google\.com\/forms\/)\S+/giu, " ");
  return /^(?:(?:пожалуйста[,]?\s*)?(?:заполн\p{L}*|пройд\p{L}*)?(?:\s+(?:эту\s+)?(?:анкет\p{L}*|форм\p{L}*))?|(?:please\s+)?(?:fill|complete)?(?:\s+(?:this\s+)?(?:form|questionnaire))?)?[\s:;,.!—–-]*$/iu.test(normalizeRiskText(residual));
}

function riskQuestionAnswerType(question: RiskQuestion): "text" | "single_choice" | "multi_choice" {
  return question.type === "single_choice" || question.type === "multi_choice" ? question.type : "text";
}

function normalizeRiskText(value: string): string {
  return normalizeAutomationSafetyText(value);
}

function hasCandidateSpecificAssertion(text: string): boolean {
  return CANDIDATE_SPECIFIC_ASSERTION.test(text) || CANDIDATE_FACT_NOUN_PHRASE.test(text);
}

function hasUnsupportedExternalAction(text: string, allowCurrentGoogleFormRequest = false): boolean {
  if (
    CANDIDATE_PAYMENT_ACTION.test(text)
    || DANGEROUS_EXTERNAL_ACTION.test(text)
    || OFFLINE_OR_THIRD_PARTY_ACTION.test(text)
  ) return true;
  const residual = allowCurrentGoogleFormRequest ? text.replace(CURRENT_GOOGLE_FORM_REQUEST, " ") : text;
  CURRENT_GOOGLE_FORM_REQUEST.lastIndex = 0;
  return EXTERNAL_NAVIGATION_ACTION.test(residual);
}

function collectText(...values: unknown[]): string {
  const result: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (result.length >= 100 || depth > 4) return;
    if (typeof value === "string") { result.push(value.slice(0, 10_000)); return; }
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
    if (!value || typeof value !== "object") return;
    for (const item of Object.values(value as Record<string, unknown>)) visit(item, depth + 1);
  };
  for (const value of values) visit(value, 0);
  return result.join("\n");
}

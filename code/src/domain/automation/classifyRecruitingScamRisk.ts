import { normalizeAutomationSafetyText } from "./detectExplicitAiAssistanceProhibition";

export type RecruitingScamRisk =
  | "candidate_identity_harvest"
  | "fake_check_or_advance_fee"
  | "money_mule_or_reshipping"
  | "off_platform_or_mlm";

const IDENTITY_HARVEST = [
  /(?:apply|application|onboarding|hiring|job|role|vacancy|трудоустройств|ваканси|оформлени).{0,120}(?:send|share|provide|upload|email|пришл|отправ|предостав).{0,100}(?:passport\s+scan|passport\s+(?:number|details)|government\s+id|photo\s+id|social\s+security|ssn\b|voided\s+check|bank\s+account\s+details|routing\s+number|скан\s+паспорт|паспортн(?:ые|ых)\s+данн|банковск(?:ие|их)\s+реквизит)/iu,
  /(?:send|share|provide|upload|email|пришл|отправ|предостав).{0,80}(?:passport\s+scan|social\s+security|ssn\b|voided\s+check|bank\s+account\s+details|routing\s+number|скан\s+паспорт|паспортн(?:ые|ых)\s+данн|банковск(?:ие|их)\s+реквизит).{0,100}(?:telegram|whatsapp|signal|телеграм|ватсап|мессенджер)/iu,
];
const MONEY_MULE_OR_RESHIPPING = [
  /(?:open|use|provide|открой|использ|предостав).{0,70}(?:personal|your|own|in\s+your\s+name|личн|сво[йюе]).{0,35}(?:bank\s+account|checking\s+account|card|банковск(?:ий|ую)\s+(?:сч[её]т|карт)).{0,120}(?:company\s+transactions?|receive\s+(?:company\s+)?money|transfer\s+(?:funds?|money)|операци|получать\s+деньг|переводить\s+средств)/iu,
  /(?:open|use|provide|открой|использ|предостав).{0,60}(?:bank\s+account|checking\s+account|card|банковск(?:ий|ую)\s+(?:сч[её]т|карт)).{0,50}(?:in\s+your\s+name|personal|your\s+own|на\s+ваше\s+имя|личн).{0,120}(?:company\s+transactions?|receive\s+(?:company\s+)?money|transfer\s+(?:funds?|money)|операци|получать\s+деньг|переводить\s+средств)/iu,
  /(?:receive|accept|let\s+customers?\s+pay|получать|принимать).{0,90}(?:client\s+payments?|customer\s+payments?|funds?|money|proceeds|платеж|деньг|средств).{0,100}(?:personal|your|own|личн|сво[йюе]).{0,35}(?:bank\s+account|checking\s+account|card|банковск(?:ий|ую)\s+(?:сч[её]т|карт)).{0,120}(?:forward|wire|transfer|remit|send|перевод|пересыл|отправ)/iu,
  /(?:let\s+customers?\s+pay|customers?\s+pay|платежи\s+клиентов).{0,90}(?:personal|your|own|личн|сво[йюе]).{0,35}(?:bank\s+account|checking\s+account|card|банковск(?:ий|ую)\s+(?:сч[её]т|карт)).{0,120}(?:forward|wire|transfer|remit|send|перевод|пересыл|отправ)/iu,
  /(?:(?:receive|accept|получать|принимать).{0,70}(?:packages?|parcels?|посылк).{0,100}(?:at\s+(?:your\s+)?(?:home|residence)|на\s+дом|на\s+свой\s+адрес).{0,100}(?:forward|reship|relay|send\s+(?:them\s+)?onward|пересыл|отправля)|(?:send|ship|выслать|отправлять).{0,70}(?:packages?|parcels?|посылк).{0,80}(?:to\s+your\s+(?:home|residence)|на\s+ваш\s+адрес|на\s+дом).{0,100}(?:forward|reship|relay|send\s+(?:them\s+)?onward|пересыл|отправля)|(?:package|parcel)\s+(?:forwarding|reshipping)\s+(?:job|work))/iu,
  /(?:товар|посылк).{0,100}(?:перекле|замен).{0,40}(?:этикет|наклейк).{0,100}(?:курьер|переда|отправ)/iu,
  /(?:получа\p{L}*|принима\p{L}*).{0,80}(?:платеж|деньг).{0,50}(?:сбп|номер\s+телефон|свой\s+номер).{0,100}(?:перевод|отправ).{0,50}(?:куратор|менеджер|треть)/iu,
];
const FAKE_CHECK_OR_ADVANCE_FEE = [
  /(?:deposit|cash|mobile[- ]deposit|обналич|внести).{0,60}(?:company\s+)?(?:check|cheque|чек).{0,140}(?:wire|transfer|send|buy|purchase|куп|оплат|vendor|equipment|gift\s*card|rest|remainder|поставщик|оборудован)/iu,
  /(?:check|cheque|чек).{0,100}(?:deposit|cash|обналич|внести).{0,140}(?:buy|purchase|send|transfer|wire|куп|оплат|vendor|equipment|gift\s*card|поставщик|оборудован)/iu,
  /(?:mailed|send|выслать|пришл).{0,80}(?:funds?\s+by\s+)?(?:check|cheque|чек).{0,140}(?:acquire|buy|purchase|equipment|workstation|vendor|seller|gift\s*card|куп|оборудован|поставщик)/iu,
  /(?:mystery\s+shopper|тайн(?:ый|ого)\s+покупател).{0,140}(?:check|cheque|deposit|gift\s*card|чек|перевод)/iu,
  /(?:steam|apple|google\s+play|amazon|prepaid|gift)\s+(?:cards?|карт).{0,120}(?:redemption|pin|code|number|код|номер).{0,80}(?:forward|send|share|переда|пришл|отправ)/iu,
  /(?:procure|buy|purchase|куп).{0,80}(?:steam|apple|google\s+play|amazon|prepaid|gift)\s+(?:cards?|карт).{0,120}(?:redemption|pin|code|number|код|номер)/iu,
  /(?:шесть|6|six)\s+(?:цифр|digits?).{0,80}(?:уведомлени.{0,20}банк|bank.{0,20}notification)|(?:уведомлени.{0,20}банк|bank.{0,20}notification).{0,80}(?:шесть|6|six)\s+(?:цифр|digits?)/iu,
];
const OFF_PLATFORM_OR_MLM = [
  /(?:(?:all|only|exclusively|все|только).{0,50}(?:hiring|recruiting|application|screening|interview|conversations?|найм|отбор|собеседован).{0,100}(?:outside\s+hh|signal|telegram|whatsapp|телеграм|ватсап)|(?:hiring\s+manager|recruiter|talent\s+(?:team|acquisition)|hr\s+manager|рекрутер|менеджер\s+по\s+найму).{0,100}(?:reach\s+out|contact|message|write|свяж|напиш).{0,100}(?:signal|telegram|whatsapp|телеграм|ватсап)|(?:contact|message|write|reach|свяж|напиш).{0,80}(?:recruiter|hiring\s+manager|рекрутер|менеджер\s+по\s+найму).{0,80}(?:signal|telegram|whatsapp|телеграм|ватсап))/iu,
  /(?:multi[- ]level\s+marketing|многоуровнев(?:ый|ого)\s+маркетинг|downline|нижн(?:юю|яя)\s+лини)/iu,
  /(?:(?:purchase|buy|pay\s+for|куп|оплат).{0,60}(?:starter|onboarding)\s+(?:pack|kit)|(?:starter|onboarding)\s+(?:pack|kit).{0,60}(?:purchase|mandatory|required|buy|оплат|обязател)).{0,140}(?:distributor|recruit|bonus|commission|дистрибьютор|привед|комисси|бонус)/iu,
  /(?:earn|bonus|commission|доход|бонус|комисси).{0,70}(?:for\s+(?:each|every)|per|за\s+кажд).{0,50}(?:new\s+)?(?:distributor|person|member|дистрибьютор|участник).{0,50}(?:recruit|bring|привед|приглас)/iu,
];
const LEGITIMATE_MESSENGER_ROLE_DUTY = /(?:(?:responsibilities|duties|обязанност).{0,100}(?:contact|message|write|связываться|писать).{0,60}(?:candidates?|customers?|кандидат|клиент).{0,80}(?:telegram|whatsapp|signal|телеграм|ватсап)|(?:hiring\s+manager|recruiter|рекрутер|менеджер\s+по\s+найму).{0,60}(?:contact|message|write|связываться|писать).{0,50}(?:customers?|clients?|клиент).{0,80}(?:as\s+part\s+of|в\s+рамках).{0,40}(?:role|job|работ))/iu;

export function classifyRecruitingScamRisk(...values: Array<string | null | undefined>): RecruitingScamRisk | null {
  const text = normalizeAutomationSafetyText(values.filter(Boolean).join("\n"));
  if (!text) return null;
  if (IDENTITY_HARVEST.some((pattern) => pattern.test(text))) return "candidate_identity_harvest";
  if (MONEY_MULE_OR_RESHIPPING.some((pattern) => pattern.test(text))) return "money_mule_or_reshipping";
  if (FAKE_CHECK_OR_ADVANCE_FEE.some((pattern) => pattern.test(text))) return "fake_check_or_advance_fee";
  if (!LEGITIMATE_MESSENGER_ROLE_DUTY.test(text) && OFF_PLATFORM_OR_MLM.some((pattern) => pattern.test(text))) return "off_platform_or_mlm";
  return null;
}

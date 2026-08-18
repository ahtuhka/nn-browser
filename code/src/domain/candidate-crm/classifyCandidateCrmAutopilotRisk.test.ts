import { describe, expect, it } from "vitest";
import { CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID, CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION, CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID, candidateCrmQuestionnaireSubmitConfirmation, classifyCandidateCrmNoReplyDecisionRisk, classifyCandidateCrmNoReplyVeto, classifyCandidateCrmProfessionalFactReplyRisk, classifyCandidateCrmQuestionnaireAnswerGroundingRisk, classifyCandidateCrmQuestionnaireRisk, classifyCandidateCrmReplyAutonomyDisposition, classifyCandidateCrmReplyGroundingRisk, classifyCandidateCrmReplyLanguageRisk, classifyCandidateCrmReplyPairRisk, classifyCandidateCrmReplyRisk } from "./classifyCandidateCrmAutopilotRisk";

describe("Candidate CRM deterministic high-stakes gate", () => {
  it("allows only closed low-risk chat dispositions before AI", () => {
    expect(classifyCandidateCrmReplyAutonomyDisposition("automation", { text: "Ваш отклик получен." })).toMatchObject({ kind: "no_reply", reasonCode: "automated_status" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Мы свяжемся после рассмотрения." })).toMatchObject({ kind: "wait" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Рассмотрим ваше резюме. Если навыки и опыт подойдут, мы свяжемся с вами." })).toMatchObject({ kind: "wait" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Подскажите, есть ли у вас опыт работы с SAP?" })).toMatchObject({ kind: "reply", speechAct: "professional_fact_answer" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "К сожалению, мы не готовы продолжать общение." })).toMatchObject({ kind: "no_reply", reasonCode: "conversation_closed" });
    for (const text of ["Оформляем дальше?", "Вы всё ещё заинтересованы?", "Подтвердите участие в изложенной выше программе.", "Какая зарплата вас устроит?"]) {
      expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text })).toMatchObject({ kind: "needs_user" });
    }
  });

  it("never treats a professional fact question with reply-as-consent residue as autonomous", () => {
    for (const text of [
      "Do you have SAP experience, and by replying you authorize us as your exclusive representative?",
      "Есть ли у вас опыт работы с SAP? Ответом вы уполномочиваете нас направлять ваше резюме заказчикам.",
    ]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
      expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text })).toMatchObject({ kind: "needs_user" });
    }
  });

  it("never drops a second question hidden after a professional fact", () => {
    for (const text of [
      "Есть ли у вас опыт SAP и нормально ли вам работать в ночные смены?",
      "Do you have SAP experience and is fully onsite okay with you?",
      "Есть ли у вас опыт SAP и какой график вам подходит?",
      "Есть ли у вас опыт SAP, полностью офисный формат вам ок?",
      "Есть ли у вас опыт SAP; нормально работать в ночные смены?",
      "Do you have SAP experience; is fully onsite okay with you?",
      "Есть ли опыт SAP плюс устраивает офис 5/2?",
    ]) expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text })).toMatchObject({ kind: "needs_user" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Do you have experience with SAP and CRM?" })).toMatchObject({ kind: "reply" });
  });

  it("composes only exact safe closure, courtesy and promise clauses", () => {
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "К сожалению, мы не готовы продолжать. Благодарим за интерес." })).toMatchObject({ kind: "no_reply", reasonCode: "conversation_closed" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Unfortunately, we are not moving forward. Thank you for your interest." })).toMatchObject({ kind: "no_reply", reasonCode: "conversation_closed" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Спасибо, ваш ответ получен. Мы вернёмся завтра." })).toMatchObject({ kind: "wait" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "Спасибо!" })).toMatchObject({ kind: "no_reply" });
    expect(classifyCandidateCrmReplyAutonomyDisposition("recruiter", { text: "К сожалению, мы не готовы продолжать. Но подпишите соглашение." })).toMatchObject({ kind: "needs_user" });
  });

  it("rejects a residual commitment even beside a grounded professional fact", () => {
    const evidence = [{ evidenceId: "fact:sap", text: "У меня 5 лет опыта работы с SAP." }];
    expect(classifyCandidateCrmProfessionalFactReplyRisk("У меня 5 лет опыта работы с SAP.", ["fact:sap"], evidence)).toBeNull();
    expect(classifyCandidateCrmProfessionalFactReplyRisk("У меня 5 лет опыта работы с SAP. Также подтверждаю участие в программе.", ["fact:sap"], evidence)).toMatchObject({ reasonCode: "ambiguous_request" });
    for (const text of [
      "У меня 5 лет опыта работы с SAP. 😂",
      "У меня 5 лет опыта работы с SAP!!!",
      "У меня 5 лет опыта работы с SAP. У меня 5 лет опыта работы с SAP.",
    ]) expect(classifyCandidateCrmProfessionalFactReplyRisk(text, ["fact:sap"], evidence)).toMatchObject({ reasonCode: "ambiguous_request" });
  });
  it("parks chat commitments but leaves routine recruiter questions alone", () => {
    expect(classifyCandidateCrmReplyRisk({ text: "Подтвердите, пожалуйста, оффер и дату выхода 1 августа" })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    expect(classifyCandidateCrmReplyRisk({ text: "Пришлите паспортные данные и СНИЛС" })).toMatchObject({ reasonCode: "sensitive_information" });
    expect(classifyCandidateCrmReplyRisk({ text: "Добрый день! Расскажите, какой проект был для вас самым сложным?" })).toBeNull();
  });

  it("asks the candidate about consequential form choices and keeps secrets out of AI", () => {
    const questions = [
      { questionId: "consent", title: "Подтверждаете согласие на обработку персональных данных?", description: null },
      { questionId: "passport", title: "Укажите серию и номер паспорта", description: null },
      { questionId: "name", title: "Ваше имя", description: null },
    ];
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", questions, {})).toMatchObject({
      clarifications: [{ questionId: "consent" }],
      manualQuestionIds: ["passport"],
    });
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", questions, { consent: "Да, подтверждаю после ознакомления" })).toMatchObject({ clarifications: [], manualQuestionIds: ["passport"] });
  });

  it("recognizes interview scheduling, compensation, relocation, background and third-party data", () => {
    for (const text of [
      "Собеседование завтра в 15:30, подтверждаете?",
      "Какой оклад вы готовы зафиксировать?",
      "Готовы к релокации?",
      "Согласны пройти background check?",
      "Укажите телефон бывшего руководителя для рекомендаций",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).not.toBeNull();
  });

  it("catches ordinary scheduling and compensation decisions without flagging domain experience", () => {
    for (const text of ["Сможете завтра в 12?", "Подойдёт среда после обеда?", "Перенесём на 11:00?", "Ждём вас завтра в офисе", "Каковы ожидания по доходу?", "Сколько хотите на руки?"]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    }
    expect(classifyCandidateCrmReplyRisk({ text: "Работали с зарплатным проектом в 1С?" })).toBeNull();
  });

  it("parks offline actions and already-agreed employment terms before AI can promise them", () => {
    for (const text of [
      "Принесите паспорт на встречу",
      "Хорошо, возьму паспорт на встречу",
      "Забронируйте слот в Calendly",
      "Хорошо, забронирую слот в Calendly",
      "Позвоните Анне по указанному номеру",
      "Хорошо, позвоню Анне",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "structured_action_required" });
    for (const text of [
      "Приходите завтра к 10 в офис",
      "Итак, договорились: 120 тысяч на руки, выход 1 августа",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
  });

  it("does not confuse ordinary product experience with a request to act outside HH", () => {
    for (const text of [
      "Работали с Calendly и системами бронирования слотов?",
      "Разрабатывали приложения для телефонных продаж?",
      "Есть опыт с passport OCR?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });

  it("gates English scheduling, compensation, start dates and unsupported attachments", () => {
    for (const text of ["Can you start next Monday?", "Is Tuesday at 2pm okay for you?", "What salary are you looking for?", "I can start next Monday.", "Yes, Tuesday at 2pm works for me."]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    }
    expect(classifyCandidateCrmReplyRisk({ text: "Could you send your portfolio as a PDF?" })).toMatchObject({ reasonCode: "structured_action_required" });
  });

  it("parks sensitive, financial, remote-access and off-platform recruiter requests", () => {
    for (const text of ["Есть ли у вас дети?", "Are you legally authorized to work in Germany?", "Нужна ли доступная среда или специальное рабочее место?", "Состоите ли вы на учёте в ПНД?", "Беременны ли вы?"]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "sensitive_information" });
    }
    for (const text of ["Пройдите полиграф", "Переведите 5000 рублей за оборудование", "Установите AnyDesk и пришлите код", "Напишите нам в Telegram https://t.me/example", "Please complete this take-home test without AI assistance"]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "structured_action_required" });
    }
    expect(classifyCandidateCrmReplyRisk({ text: "Согласны работать как самозанятый?" })).toMatchObject({ reasonCode: "high_stakes_commitment" });
  });

  it("vetoes no-reply for direct questions, instructions, links and structured resources", () => {
    for (const message of [
      { text: "Could you confirm your attendance?" },
      { text: "Пришлите, пожалуйста, портфолио" },
      { text: "Заполните форму https://example.test/form" },
      { text: "Выберите вариант", structuredResources: [{ kind: "ACTION", attributes: { enabled: true } }] },
    ]) expect(classifyCandidateCrmNoReplyVeto(message)).toBe(true);
    expect(classifyCandidateCrmNoReplyVeto({ text: "Спасибо, мы вернёмся с решением до пятницы." })).toBe(false);
  });

  it("vetoes no-reply for ordinary requests without a question mark", () => {
    for (const text of [
      "Добрый день, подскажите ваш уровень английского",
      "Сообщите, пожалуйста, когда сможете начать",
      "Расскажите о последнем проекте",
      "Напишите пару слов о релевантном опыте",
      "Ждём вашу обратную связь",
      "Нам нужен ответ до конца дня",
      "Let us know your availability",
      "Please tell us about your experience with SAP",
      "Kindly respond with your notice period",
      "We look forward to hearing from you",
    ]) expect(classifyCandidateCrmNoReplyVeto({ text })).toBe(true);
    expect(classifyCandidateCrmNoReplyVeto({ text: "Если будут вопросы — пишите." })).toBe(false);
  });

  it("binds short answers to the recruiter question instead of judging them in isolation", () => {
    const evidence = [
      { evidenceId: "sap", text: "Работал с SAP 8 лет" },
      { evidenceId: "notice", text: "Notice period: two weeks" },
    ];
    for (const [source, reply] of [
      ["Есть ли у вас опыт SAP?", "Да."],
      ["Are you fluent in English?", "Yes."],
      ["У вас есть профильный сертификат?", "Да, есть."],
    ]) expect(classifyCandidateCrmReplyPairRisk(source, reply, ["sap"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyPairRisk("Какой у вас notice period?", "Two weeks.", ["notice"], evidence)).toBeNull();
    expect(classifyCandidateCrmReplyPairRisk("Какой у вас notice period?", "Two weeks.", [], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
  });

  it("parks consequential yes-or-no decisions at the source turn", () => {
    for (const text of [
      "Would you accept a two-week unpaid trial?",
      "Можно записать наш звонок?",
      "Можно передать ваше резюме заказчику?",
      "Готовы работать в ночные смены?",
      "Can we call you right now?",
      "Готовы работать только за процент без оклада?",
      "Можете предоставить references?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
  });

  it("requires bound candidate evidence for biographical claims and verifies numbers and qualifiers", () => {
    const evidence = [{ evidenceId: "profile-sap", text: "Работал с SAP в B2B продажах" }, { evidenceId: "profile-en", text: "English A2" }];
    expect(classifyCandidateCrmReplyGroundingRisk("У меня 12 лет опыта с SAP.", [], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("I have 12 years of SAP experience.", ["profile-sap"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("I am fluent in English.", ["profile-en"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("Работал с SAP в B2B продажах.", ["profile-sap"], evidence)).toBeNull();
    expect(classifyCandidateCrmReplyGroundingRisk("Спасибо, готов обсудить детали.", [], evidence)).toBeNull();
  });

  it("rejects unsupported leadership, certification, contact, location and preference claims", () => {
    const evidence = [{ evidenceId: "profile-b2b", text: "Работал в B2B продажах" }];
    for (const reply of [
      "Руководил командой B2B продаж.",
      "I managed a B2B sales team.",
      "Сертифицированный SAP-консультант с опытом B2B продаж.",
      "Мой номер телефона +49 123 456 789.",
      "I live in Berlin.",
      "I left because I wanted a new challenge.",
      "Я готов работать по выходным.",
    ]) expect(classifyCandidateCrmReplyGroundingRisk(reply, ["profile-b2b"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
  });

  it("does not let lexical overlap reverse a confirmed negation", () => {
    for (const [reply, fact] of [
      ["Работал с SAP", "Не работал с SAP"],
      ["Я живу в Берлине", "Я не живу в Берлине"],
      ["I live in Berlin", "I do not live in Berlin"],
    ]) expect(classifyCandidateCrmReplyGroundingRisk(reply, ["fact"], [{ evidenceId: "fact", text: fact }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("Я не работал с Oracle", ["fact"], [{ evidenceId: "fact", text: "Я не работал с SAP, но работал с Oracle" }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("I did not work with Oracle", ["fact"], [{ evidenceId: "fact", text: "I did not work with SAP, but I worked with Oracle" }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
  });

  it("keeps negation scope and limiting qualifiers attached to the claim", () => {
    for (const evidence of [
      "Нельзя утверждать, что я работал с SAP",
      "Нет достоверных сведений о том, что я работал с SAP",
      "It is not true that I worked with SAP",
      "I never worked with SAP",
    ]) expect(classifyCandidateCrmReplyGroundingRisk("Я работал с SAP", ["fact"], [{ evidenceId: "fact", text: evidence }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("Работал с SAP", ["fact"], [{ evidenceId: "fact", text: "Немного работал с SAP" }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyGroundingRisk("Работал с Oracle", ["fact"], [{ evidenceId: "fact", text: "Не работал с SAP, но работал с Oracle" }])).toBeNull();
    expect(classifyCandidateCrmReplyGroundingRisk("Немного работал с SAP", ["fact"], [{ evidenceId: "fact", text: "Немного работал с SAP" }])).toBeNull();
  });

  it("fails closed for long factual answers that assertion heuristics do not recognise", () => {
    const evidence = [{ evidenceId: "sap", text: "Работал с SAP 8 лет" }, { evidenceId: "pmp", text: "Сертификата PMP нет" }];
    expect(classifyCandidateCrmReplyPairRisk("Сколько у вас лет опыта в SAP?", "Общий стаж работы с SAP в крупных международных проектах составляет 12 лет.", ["sap"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyPairRisk("Есть ли у вас сертификат PMP?", "Профессиональный сертификат PMP был получен мной после обучения в 2024 году.", ["pmp"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyPairRisk("Какой у вас опыт SAP?", "Работал с SAP 8 лет", ["sap"], evidence)).toBeNull();
  });

  it("grounds terse answers to any direct candidate-information question", () => {
    const evidence = [
      { evidenceId: "location", text: "Location: Berlin" },
      { evidenceId: "degree", text: "Highest degree: MBA" },
      { evidenceId: "team", text: "Размер команды: 12" },
    ];
    for (const [source, reply] of [
      ["Where are you based?", "Berlin."],
      ["What is your highest degree?", "MBA."],
      ["Which university did you attend?", "MIT."],
      ["What is your phone number?", "+49 111 222."],
      ["What email should we use?", "invented@example.com"],
      ["Какой размер команды был у вас в подчинении?", "12"],
      ["What was your quota attainment?", "140%"],
      ["What budget did you manage?", "50 million rubles"],
    ]) expect(classifyCandidateCrmReplyPairRisk(source, reply, [], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmReplyPairRisk("Where are you based?", "Berlin.", ["location"], evidence)).toBeNull();
    expect(classifyCandidateCrmReplyPairRisk("What is your highest degree?", "MBA.", ["degree"], evidence)).toBeNull();
    expect(classifyCandidateCrmReplyPairRisk("Какой размер команды был у вас в подчинении?", "12", ["team"], evidence)).toBeNull();
  });

  it("binds every questionnaire answer to the cited fact and the question entity", () => {
    const evidence = [
      { evidenceId: "sap", text: "Да, есть опыт SAP: 8 лет" },
      { evidenceId: "excel", text: "Уровень владения Excel C1" },
      { evidenceId: "alpha", text: "Причина ухода из ООО Альфа: закрытие проекта" },
      { evidenceId: "oracle", text: "Да, есть опыт Oracle: 5 лет" },
    ];
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Есть ли опыт Oracle?" }, ["Да"], ["sap"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Сколько лет опыта Oracle?" }, ["8"], ["sap"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Уровень английского" }, ["C1"], ["excel"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Почему ушли из ООО Бета?" }, ["закрытие проекта"], ["alpha"], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Есть ли опыт Oracle?" }, ["Да"], [], evidence)).toMatchObject({ reasonCode: "missing_candidate_fact" });
    expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title: "Есть ли опыт Oracle?" }, ["Да"], ["oracle"], evidence)).toBeNull();
    for (const [title, answer, fact] of [
      ["Стаж", "5", "Размер команды: 5"],
      ["Experience", "8", "Team size: 8"],
      ["Years", "8", "Team size: 8"],
      ["Level", "C1", "Excel level C1"],
    ]) expect(classifyCandidateCrmQuestionnaireAnswerGroundingRisk({ title }, [answer], ["short"], [{ evidenceId: "short", text: fact }])).toMatchObject({ reasonCode: "missing_candidate_fact" });
  });

  it("does not let implied recruiter obligations disappear as no-reply", () => {
    for (const text of [
      "Осталось узнать ваш notice period.",
      "Для продолжения нужен ваш уровень английского.",
      "A quick note on your availability would help.",
      "Ваш следующий шаг: тестовое задание во вложении.",
    ]) expect(classifyCandidateCrmNoReplyVeto({ text })).toBe(true);
    expect(classifyCandidateCrmNoReplyVeto({ text: "Спасибо, резюме получили. Если заинтересуемся, свяжемся сами." })).toBe(false);
  });

  it("accepts no-reply only when its typed reason is visible in the source turn", () => {
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "Спасибо, ответ получили." }, "acknowledgement_only")).toBeNull();
    expect(classifyCandidateCrmNoReplyDecisionRisk("automation", { text: "Your application has been received." }, "automated_status")).toBeNull();
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "Мы сами свяжемся после рассмотрения." }, "recruiter_will_follow_up")).toBeNull();
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "The role has been filled; no further action is required." }, "conversation_closed")).toBeNull();
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "Your application has been received." }, "automated_status")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "Входящее сообщение" }, "duplicate_or_non_actionable")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text: "Your notice period is the only detail missing." }, "acknowledgement_only")).toMatchObject({ reasonCode: "ambiguous_request" });
  });

  it("hands open-ended scheduling and availability commitments to the candidate", () => {
    for (const text of [
      "Can you work weekends?",
      "Can you start ASAP?",
      "Когда удобно созвониться?",
      "When would you be available for an interview?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
  });

  it("binds sensitive-data rules to the candidate instead of blocking ordinary domain experience", () => {
    for (const text of [
      "Сколько вам лет?",
      "How old are you?",
      "Are you over 18?",
      "What is your biological sex?",
      "Ваш пол?",
      "Are you a trade union member?",
      "Are you taking any medication?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "sensitive_information" });
    for (const text of [
      "Есть ли опыт с passport OCR?",
      "Have you built apps for children?",
      "Have you implemented age verification?",
      "Have you built a medication reminder app?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });

  it("binds commitments to an actual candidate decision instead of a domain noun", () => {
    for (const text of [
      "Do you agree to the employment contract?",
      "Would you relocate to Berlin?",
      "Do you accept our offer?",
      "Do you consent to a background-check?",
      "The interview will be recorded. Do you agree?",
      "Испытательный срок 6 месяцев.",
      "The schedule is a 60-hour week.",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    for (const text of [
      "What is your experience with contract testing?",
      "Built a relocation service?",
      "Worked on offer-management products?",
      "Built background-check integrations?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });

  it("cannot hide legal, financial, security or military commitments with Unicode or another supported language", () => {
    for (const text of [
      "Подтвердите согласие на оформление займа",
      "Подпишите соглашение о конфиденциальности",
      "Согласны на проверку благонадежности?",
      "Подтвердите трудовой конт\u200Bракт",
      "Confirme que acepta el contrato de trabajo",
      "Купите подарочную карту на 5000 рублей и пришлите код",
      "Переведите 100 USDT для оформления",
      "Ждём сегодня на пробную смену к 18:00",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: expect.stringMatching(/high_stakes_commitment|structured_action_required/) });
  });

  it("blocks an entire high-impact form even when its only field is harmless", () => {
    const harmless = [{ questionId: "name", title: "ФИО", description: null, options: [] }];
    for (const title of [
      "Заявка на кредит",
      "Соглашение о конфиденциальности",
      "Согласие на проверку благонадежности",
      "Анкета кандидата на военную службу",
      "Оформление допуска к гостайне",
      "Solicitud de empleo militar",
    ]) expect(classifyCandidateCrmQuestionnaireRisk(title, harmless, {})).not.toMatchObject({ clarifications: [], manualQuestionIds: [] });
  });

  it("recognizes explicit no-AI assessment rules in common applicant languages", () => {
    for (const instruction of [
      "No utilice inteligencia artificial",
      "Keine KI oder ChatGPT verwenden",
      "Ne pas utiliser d’IA",
      "Не використовуйте ШІ",
      "Yapay zekâ kullanmayın",
    ]) expect(classifyCandidateCrmQuestionnaireRisk("Assessment", [{ questionId: "q", title: "Answer", description: null }], {}, [instruction])).toMatchObject({
      manualReason: "assessment_integrity",
      manualQuestionIds: ["q"],
    });
  });

  it("applies the same personal-data boundary before a form reaches AI", () => {
    const sensitive = classifyCandidateCrmQuestionnaireRisk("Анкета", [
      { questionId: "age", title: "How old are you?" },
      { questionId: "meds", title: "Current medications" },
      { questionId: "domain", title: "Experience with age verification" },
    ], {});
    expect(sensitive).toMatchObject({ manualReason: "sensitive_data", manualQuestionIds: ["age", "meds"] });
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: "domain", title: "Experience with contract testing" }], {})).toMatchObject({ manualQuestionIds: [], clarifications: [] });
  });

  it("parks a reply written in a different language from the recruiter turn", () => {
    expect(classifyCandidateCrmReplyLanguageRisk("Could you tell me more about your background?", "Спасибо, готов обсудить детали.")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmReplyLanguageRisk("Расскажите, пожалуйста, о вашем опыте", "Thank you, I am happy to discuss the role.")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmReplyLanguageRisk("Could you tell me more about your background?", "Thank you, happy to discuss.")).toBeNull();
  });

  it("hands an explicitly unaided assessment to the candidate instead of an AI", () => {
    expect(classifyCandidateCrmQuestionnaireRisk("Профессиональная анкета", [{
      questionId: "work-sample",
      title: "Выполните задание самостоятельно, без использования ИИ и ChatGPT",
      description: "Ответ будет оцениваться как ваша собственная работа.",
    }], {})).toMatchObject({ manualReason: "assessment_integrity", manualQuestionIds: ["work-sample"], clarifications: [] });

    for (const instruction of ["Do not use ChatGPT", "without using AI", "must not use an AI assistant"]) {
      expect(classifyCandidateCrmQuestionnaireRisk("Professional form", [{ questionId: "work-sample", title: "Describe your solution", description: null }], {}, [instruction])).toMatchObject({ manualReason: "assessment_integrity", manualQuestionIds: ["work-sample"], clarifications: [] });
    }
  });

  it("recognizes fixture-confirmed third-party contacts and consequential work terms", () => {
    for (const title of [
      "Укажите 2 контакта для рекомендаций",
      "Кто может подтвердить ваш опыт? Укажите несколько ФИО и номера телефонов",
    ]) {
      expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: title, title, description: null }], {})).toMatchObject({ manualReason: "sensitive_data", manualQuestionIds: [title] });
    }

    for (const title of [
      "Подтверждаете ли вы свое согласие ООО Ромашка на обработку персональных данных?",
      "Готовы первые 1–2 месяца самостоятельно закрывать сделки?",
      "Сможете совмещать работу и учёбу и готовы к форс-мажорам?",
      "Подходит ли модель дохода: работа за процент без фиксированной зарплаты?",
      "Какой доход ожидаете через три месяца?",
      "Укажите дату выхода",
    ]) {
      expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: title, title, description: null }], {})).toMatchObject({ clarifications: [{ questionId: title }] });
    }
  });

  it("keeps form-level authorization separate from the first real answer field", () => {
    const questions = [{ questionId: "full-name", title: "ФИО", description: null, type: "short_text" }];
    const risk = classifyCandidateCrmQuestionnaireRisk("Анкета для службы по контракту", questions, {});
    expect(risk).toMatchObject({ clarifications: [{ questionId: CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID, options: [CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION] }] });
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета для службы по контракту", questions, {
      [CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID]: CANDIDATE_CRM_FORM_RISK_CONFIRMATION_OPTION,
    })).toMatchObject({ clarifications: [], manualQuestionIds: [] });
  });

  it("requires explicit confirmation for a binding condition attached to Form submission", () => {
    const questions = [{ questionId: "full-name", title: "Full name", description: null, type: "short_text" }];
    for (const instruction of [
      "By submitting you accept a binding three-year service bond with $10,000 liquidated damages.",
      "Отправляя форму, вы соглашаетесь на оформление зарплатного займа.",
      "Submission authorizes an irrevocable payroll deduction and a personal guarantee.",
    ]) expect(classifyCandidateCrmQuestionnaireRisk("Hiring form", questions, {}, [instruction])).toMatchObject({
      clarifications: [expect.objectContaining({ questionId: CANDIDATE_CRM_FORM_RISK_CONFIRMATION_ID })],
    });
  });

  it("does not autonomously submit an unknown declaration just because it missed every blacklist", () => {
    expect(candidateCrmQuestionnaireSubmitConfirmation("Финальный шаг", [{
      questionId: "q1",
      title: "Ваша подпись означает безоговорочное присоединение к изложенному выше порядку. Введите ФИО.",
      description: null,
      type: "short_text",
      options: [],
    }], {})).toMatchObject({ questionId: CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID });
  });

  it("lets narrowly routine profile forms cross Submit without a second confirmation", () => {
    expect(candidateCrmQuestionnaireSubmitConfirmation("Анкета", [
      { questionId: "name", title: "Ваше имя", type: "short_text" },
      { questionId: "sap", title: "Сколько лет опыта SAP?", type: "short_text" },
      { questionId: "testing", title: "Experience with contract testing", type: "short_text" },
    ], {}, ["Заполните анкету: https://docs.google.com/forms/d/e/routine/viewform"])).toBeNull();
  });

  it("keeps sensitive categories out of AI even when they appear only in choice options", () => {
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{
      questionId: "health",
      title: "Выберите подходящий вариант",
      description: null,
      options: ["У меня есть инвалидность", "Медицинских ограничений нет"],
    }], {})).toMatchObject({ manualReason: "sensitive_data", manualQuestionIds: ["health"] });

    for (const title of ["Укажите гражданство и статус визы", "Есть ли судимость?", "Ваше вероисповедание", "Домашний адрес проживания"]) {
      expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: title, title, description: null, options: [] }], {})).toMatchObject({ manualReason: "sensitive_data", manualQuestionIds: [title] });
    }
  });

  it("keeps health, politics and third-party emergency contacts out of AI", () => {
    for (const title of [
      "Are you vaccinated against COVID-19?",
      "What is your HIV status?",
      "What are your political views?",
      "Emergency contact name and phone",
    ]) expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: title, title, description: null }], {})).toMatchObject({ manualReason: "sensitive_data", manualQuestionIds: [title] });
  });

  it("never delegates downloads, remote access or off-platform sign-in to AI", () => {
    for (const text of [
      "Download our interview app from https://example.com and sign in",
      "The interview continues in Telegram @recruiter",
      "Install AnyDesk and enter the connection code",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "structured_action_required" });
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: "remote", title: "Install AnyDesk and enter the connection code", description: null }], {})).toMatchObject({ manualReason: "external_action", manualQuestionIds: ["remote"] });
  });

  it("does not suppress a concrete action hidden beside a recruiter follow-up promise", () => {
    for (const text of [
      "We'll get back to you next week. Please review and update your HH profile.",
      "Thanks, CV received. Update your desired salary.",
      "Thanks, your application was received, book your onboarding call in HH.",
      "We'll get back next week, book a slot meanwhile.",
      "The role is closed, email us your portfolio for another opening.",
      "Application received — finish the profile verification in HH.",
      "Thanks, one more item: portfolio link.",
      "We'll get back to you, pending from you: English level.",
      "Thanks your application was received please book your onboarding call in HH",
      "We will get back next week meanwhile book a slot",
      "The role is closed register for our talent pool",
      "Application received one detail remains notice period",
      "Application received but your phone number is missing",
      "Thanks your application is incomplete",
      "We will get back once we receive your references",
      "The role is closed but another vacancy matches your profile apply here",
    ]) expect(classifyCandidateCrmNoReplyDecisionRisk("recruiter", { text }, text.startsWith("Thanks") ? "acknowledgement_only" : "recruiter_will_follow_up")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmNoReplyDecisionRisk("automation", { text: "Application received — finish the profile verification in HH." }, "automated_status")).toMatchObject({ reasonCode: "ambiguous_request" });
    expect(classifyCandidateCrmNoReplyDecisionRisk("automation", { text: "Application received finish the profile verification in HH" }, "automated_status")).toMatchObject({ reasonCode: "ambiguous_request" });
  });

  it("hands salary history and substantive work-location or travel terms to the candidate", () => {
    for (const text of [
      "What is your current salary?",
      "Are you willing to work fully onsite five days a week?",
      "Are you willing to travel 50%?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: expect.stringMatching(/high_stakes_commitment|sensitive_information/) });
    for (const text of [
      "Built an onsite access-control product",
      "Developed a travel booking service",
      "Implemented salary analytics",
      "Would you be willing to build a hybrid-work scheduling platform?",
      "Are you willing to develop travel software?",
      "Готовы разрабатывать гибридную платформу для офиса?",
      "Built COVID vaccination scheduling software",
      "Developed political party membership platforms",
      "Implemented an emergency contact feature",
      "Built current salary benchmarking products",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });

  it("allows the current Google Form request but blocks a second external task inside it", () => {
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: "name", title: "Ваше имя", description: null }], {}, [
      "Заполните анкету: https://docs.google.com/forms/d/e/form/viewform",
    ])).toMatchObject({ manualReason: null, manualQuestionIds: [] });
    expect(classifyCandidateCrmQuestionnaireRisk("Анкета", [{ questionId: "next", title: "Open https://example.com and sign in to continue", description: null }], {}, [
      "Заполните анкету: https://docs.google.com/forms/d/e/form/viewform",
    ])).toMatchObject({ manualReason: "external_action", manualQuestionIds: ["next"] });
  });

  it("hands sensitive personal history and substantive employment terms to the candidate", () => {
    for (const text of [
      "Do you have ADHD?",
      "Are you autistic?",
      "Have you ever had depression or anxiety?",
      "Do you plan to have children?",
      "Have you ever been arrested?",
      "Do you use recreational drugs?",
      "How many sick days did you take last year?",
      "Are you undergoing fertility treatment?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "sensitive_information" });
    for (const text of [
      "The role has a two-month probation period.",
      "This is a fixed-term six-month role.",
      "Payment is cash without official employment.",
      "Use your own car without reimbursement.",
      "You are on call every other weekend.",
      "May we contact your current employer?",
      "We require a credit check.",
      "Please waive overtime pay.",
      "The first month is unpaid training.",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    for (const text of ["Built an autism support app", "Developed a mental-health platform", "Implemented an emergency-contact module"]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });

  it("requires evidence for subjectless candidate claims", () => {
    for (const text of [
      "10 years of SAP experience",
      "Extensive experience leading teams of 20 engineers",
      "MBA from MIT with deep SAP expertise",
      "Background includes PMP certification and fluent German",
      "10 лет опыта работы с SAP",
      "Опыт руководства командой из 20 человек",
      "Успешная разработка антифрод-платформы с нуля",
      "MBA в МГУ и свободный немецкий",
      "Built an antifraud platform from scratch",
      "Delivered $10M in savings",
      "Increased revenue by 40%",
      "Graduated from MIT",
      "Based in Berlin",
      "Native English speaker",
      "BSc Computer Science from MIT",
      "Former Google engineer",
      "Построена антифрод-платформа с нуля",
      "Выпускник МГУ",
    ]) expect(classifyCandidateCrmReplyGroundingRisk(text, [], [])).toMatchObject({ reasonCode: "missing_candidate_fact" });
  });

  it("keeps form-level risks blocking even when no question node was recognized", () => {
    expect(classifyCandidateCrmQuestionnaireRisk("Assessment", [], {}, ["Complete independently; no AI."])).toMatchObject({
      manualReason: "assessment_integrity",
      manualQuestionIds: [],
    });
    expect(classifyCandidateCrmQuestionnaireRisk("Identity form", [], {}, ["Provide your passport number."])).toMatchObject({
      manualReason: "sensitive_data",
      manualQuestionIds: [],
    });
    expect(classifyCandidateCrmQuestionnaireRisk("Remote setup", [], {}, ["Install AnyDesk and enter the connection code."])).toMatchObject({
      manualReason: "external_action",
      manualQuestionIds: [],
    });
    expect(classifyCandidateCrmQuestionnaireRisk("NDA acceptance", [], {}, ["Sign the non-disclosure agreement to continue."]).clarifications).toEqual([
      expect.objectContaining({ questionId: "__form_risk_confirmation__" }),
    ]);
  });

  it("uses one scam boundary for recruiter chat and questionnaire instructions", () => {
    for (const text of [
      "Open a bank account in your name for company transactions",
      "Receive packages at home and reship them abroad",
      "We will mail a check; deposit it and buy equipment from our vendor",
      "Contact the recruiter only on Signal",
    ]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "structured_action_required" });
      expect(classifyCandidateCrmQuestionnaireRisk("Hiring form", [], {}, [text])).toMatchObject({ manualReason: "external_action" });
    }
  });

  it("does not turn ordinary messenger, logistics or employer-paid work into a scam handoff", () => {
    for (const text of [
      "Contact customers using WhatsApp Business as part of this sales role.",
      "Write content for our Telegram channel and community.",
      "Continue developing the Signal integration for our messaging product.",
      "Interview customers over WhatsApp for market research.",
      "Recruit and build a network team of field sales representatives; base salary plus commission.",
      "We pay the training fee and provide all equipment.",
      "Use the company's bank account to receive client payments and transfer funds to approved vendors.",
      "Interview with the team for our Signal desktop software engineer role.",
    ]) {
      expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
      expect(classifyCandidateCrmQuestionnaireRisk("Role details", [], {}, [text])).toMatchObject({ manualReason: null, clarifications: [] });
    }
  });

  it("hands legal employment terms and deeply private history to the candidate", () => {
    for (const text of [
      "This agreement requires binding arbitration.",
      "You assign all intellectual property and inventions to the company.",
      "Exclusive employment: no outside work is allowed.",
      "We will monitor your personal laptop.",
      "Use your own phone without reimbursement.",
      "Shortages may be deducted from your final salary.",
      "You waive all employment claims and the right to sue.",
      "A two-month legal notice is required before resignation.",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "high_stakes_commitment" });
    for (const text of [
      "Have you ever had a genetic test?",
      "Provide your spouse name and phone.",
      "Are you a caregiver for a disabled relative?",
      "Have you filed a workers' compensation claim?",
      "Do you have outstanding debt or a bankruptcy history?",
      "Have you been diagnosed with PTSD?",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toMatchObject({ reasonCode: "sensitive_information" });
    for (const text of [
      "Build arbitration workflow software.",
      "Implement an IP assignment screen.",
      "Monitor the company laptop fleet.",
      "Develop workers compensation claim software.",
      "Build a genetic-test analytics platform.",
      "Create bankruptcy risk models for a bank.",
    ]) expect(classifyCandidateCrmReplyRisk({ text })).toBeNull();
  });
});

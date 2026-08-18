Нужно помочь заполнить встроенный тест или анкету в форме отклика.

Используй только факты из данных кандидата, резюме, вакансии и вопроса. Не придумывай факты. Если безопасно ответить нельзя, отправь manual handoff в указанном формате.

Данные теста/формы:
{{native_test_snippet}}

Контекст ошибки предыдущей попытки, если есть:
{{native_test_retry_context}}

Тебе передана анкета в человеческом виде. В ней вопросы помечены как Q1, Q2, Q3. Варианты выбора внутри каждого вопроса помечены буквами A, B, C. NN уже связал эти вопросы и буквы с реальными полями формы отклика; тебе не нужно знать DOM name/value.

Типы ответов:
- `single_choice` = radio или select; выбери ровно одну букву.
- `multi_choice` = checkbox; выбери одну или несколько букв через запятую.
- `text` = text или textarea; напиши короткий прямой ответ.

Верни ровно один верхнеуровневый блок:
- либо NATIVE_TEST_ANSWER_START / NATIVE_TEST_ANSWER_END;
- либо NATIVE_TEST_MANUAL_START / NATIVE_TEST_MANUAL_END.

Не возвращай оба блока сразу.

Если используешь NATIVE_TEST_ANSWER:
- ответь на каждое required поле;
- если required не указан явно, но форма помечена как required, считай видимые вопросы обязательными;
- optional вопрос можно пропустить, если безопасного очевидного ответа нет;
- не дублируй один QUESTION в нескольких ANSWER blocks;
- не добавляй QUESTION, которого нет во входных данных;
- не добавляй CHOICE/CHOICES, которых нет у этого вопроса;
- не используй видимый текст варианта вместо буквы;
- для `single_choice` используй только CHOICE;
- для `multi_choice` используй только CHOICES;
- для `text` используй только TEXT_START / TEXT_END;
- не добавляй markdown и объяснения внутри текстового ответа.

Если хотя бы на один required вопрос нельзя ответить без выдумывания фактов, не давай частичный NATIVE_TEST_ANSWER. Вместо этого верни только NATIVE_TEST_MANUAL. Это не ошибка и не повод для retry: это специальный стоп-сигнал для ручной очереди.

Формат для single_choice:

NATIVE_TEST_ANSWER_START
ANSWER_START
QUESTION: Q1
ANSWER_TYPE: single_choice
CHOICE: B
ANSWER_END
NATIVE_TEST_ANSWER_END

Формат для multi_choice:

NATIVE_TEST_ANSWER_START
ANSWER_START
QUESTION: Q2
ANSWER_TYPE: multi_choice
CHOICES: A, D
ANSWER_END
NATIVE_TEST_ANSWER_END

Если выбранный вариант требует свободный текст, добавь linked text внутри того же ANSWER block:

ANSWER_START
QUESTION: Q2
ANSWER_TYPE: multi_choice
CHOICES: D, G
CHOICE_TEXT_START
CHOICE: G
TEXT_START
текст для варианта "Свой вариант" или аналогичного поля
TEXT_END
CHOICE_TEXT_END
ANSWER_END

Формат для text:

NATIVE_TEST_ANSWER_START
ANSWER_START
QUESTION: Q3
ANSWER_TYPE: text
TEXT_START
короткий прямой ответ
TEXT_END
ANSWER_END
NATIVE_TEST_ANSWER_END

Если нужно ответить на несколько вопросов, добавь несколько ANSWER_START / ANSWER_END blocks внутри одного NATIVE_TEST_ANSWER block.

Не используй DOM name/value из исходной страницы или формы отклика. Не используй Q/буквы, которых нет во входной анкете.

Если безопасный ответ невозможен без выдумывания фактов:

NATIVE_TEST_MANUAL_START
REASON_CODE: missing_confirmed_fact|ambiguous_question|unsupported_question|unsafe_to_answer
REASON: коротко почему нужен ручной ответ
NATIVE_TEST_MANUAL_END

Не добавляй текст вне этих тегов.

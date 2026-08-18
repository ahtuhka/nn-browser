import type { ProfileFieldKey } from "./candidateProfileModel"


export const profileFields: Array<{
  key: ProfileFieldKey
  navTitle: string
  required: boolean
  title: string
  description: string
  example: string
}> = [
  {
    key: "searchStrategy",
    navTitle: "Ситуация",
    required: true,
    title: "Какую работу я ищу",
    description: "Опишите желаемую работу и вашу ситуацию.",
    example: "Например: ищу удаленную работу бухгалтером на первичке, готова выйти в течение двух недель.",
  },
  {
    key: "marketOffer",
    navTitle: "Навыки",
    required: true,
    title: "Что я умею",
    description: "Опишите опыт, навыки, образование и сильные стороны.",
    example: "Например: 8 лет вела первичку и сдавала отчетность в небольших торговых компаниях, знаю 1С и Контур.",
  },
  {
    key: "desiredPrice",
    navTitle: "Условия",
    required: true,
    title: "Что я хочу от работы",
    description: "Укажите доход, график, формат и другие важные условия.",
    example: "Например: от 90 тысяч на руки, пятидневка до 18:00, удаленно или гибрид рядом с домом.",
  },
  {
    key: "stopFactors",
    navTitle: "Не подходит",
    required: true,
    title: "Что мне не подходит",
    description: "Укажите нежелательную работу и условия. Не добавляйте личные данные.",
    example: "Например: не рассматриваю холодные продажи, разъезды, серую зарплату и работу по выходным.",
  },
  {
    key: "contacts",
    navTitle: "Контакты",
    required: true,
    title: "Контактные данные",
    description: "Укажите контакты, которые можно отправить работодателю.",
    example: "Например: почта anna@mail.ru, телефон +7 900 000-00-00, Telegram @anna.",
  },
  {
    key: "coverLetterStylePreferences",
    navTitle: "Стиль письма",
    required: false,
    title: "Стиль писем",
    description: "Укажите тон, длину и слова, которых нужно избегать.",
    example: "Например: коротко и по делу, без слов «динамичный» и «амбициозный», обращение на «вы».",
  },
]

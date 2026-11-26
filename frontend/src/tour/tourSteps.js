/** Поточна версія сценаріїв туру; підвищення скидає статус проходження для всіх користувачів. */
export const TOUR_VERSION = 'v1';

const CHAT_MATCH_PREFIXES = ['/', '/workspace/', '/chat/'];

export const USER_TOUR_STEPS = [
  {
    id: 'user-welcome',
    title: 'Вітаємо у ZROZUMILOAI',
    description:
      'Короткий гід робочим середовищем: де шукати курси, обирати модель, вести діалог із RAG-джерелами та керувати темою.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-sidebar',
    title: 'Робочі простори та чати',
    description:
      'У бічній панелі зібрані призначені вам workspace із моделями та збережена історія ваших діалогів.',
    target: 'sidebar-nav',
    placement: 'right',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-chat-controls',
    title: 'Модель і керування чатом',
    description:
      'Перемикайте доступну модель у поточному workspace або очищуйте / видаляйте діалог в один клік.',
    target: 'chat-controls',
    placement: 'bottom',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-chat-input',
    title: 'Спілкування, джерела та оцінки',
    description:
      'Вводьте запит (Enter — надіслати, Shift+Enter — новий рядок). Під відповідями доступні цитати RAG-документів, оцінки 👍/👎 і кнопка «Покликати людину».',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-profile',
    title: 'Профіль, тема і повтор гіда',
    description:
      'Тут налаштовуються тема оформлення та пароль. Щоб переглянути цей гід знову, натисніть кнопку «Гід» у шапці.',
    target: 'header-profile',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

export const ADMIN_TOUR_STEPS = [
  {
    id: 'admin-welcome',
    title: 'Режим адміністратора ZROZUMILOAI',
    description:
      'Знайомство з платформою: тестування моделей у чаті, моніторинг сервісів, керування workspaces, ботами Telegram та аналітикою.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'admin-chat',
    title: 'Тестовий чат без обмежень',
    description:
      'Адміністратор може обирати будь-який workspace або тестувати моделі напряму, перевіряючи відповіді й RAG-джерела.',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'admin-dashboard',
    title: 'Огляд системи та здоровʼя',
    description:
      'На панелі огляду зібрані статуси API, Ollama, Celery Worker, Telegram Poller, RAG-індексації та кількість запитів на передачу людині.',
    target: 'admin-nav',
    placement: 'right',
    route: '/admin/dashboard',
    matchPrefixes: ['/admin/dashboard'],
  },
  {
    id: 'admin-workspaces',
    title: 'Workspaces, RAG та аналітика',
    description:
      'Створюйте робочі простори, налаштовуйте системний промпт, завантажуйте документи бази знань, переглядайте часову аналітику й прогалини знань.',
    target: 'workspaces-header',
    placement: 'bottom',
    route: '/admin/workspaces',
    matchPrefixes: ['/admin/workspaces'],
  },
  {
    id: 'admin-telegram-bots',
    title: 'Інтеграція з Telegram',
    description:
      'Підключайте токен бота, перевіряйте зʼєднання та привʼязуйте бота до потрібного workspace без перезапуску сервісів.',
    target: 'telegram-bots-header',
    placement: 'bottom',
    route: '/admin/telegram-bots',
    matchPrefixes: ['/admin/telegram-bots'],
  },
  {
    id: 'admin-chats-info',
    title: 'Журнал чатів і експорт',
    description:
      'Фільтруйте звернення за каналом (Web, Telegram, Widget), датою, оцінками чи handoff, проводьте LLM-аналіз та експортуйте датасети.',
    target: 'chats-info-header',
    placement: 'bottom',
    route: '/admin/chats',
    matchPrefixes: ['/admin/chats'],
  },
  {
    id: 'admin-models',
    title: 'Моделі Ollama',
    description:
      'Завантажуйте й керуйте локальними чат- та embedding-моделями Ollama безпосередньо з веб-інтерфейсу.',
    target: 'models-header',
    placement: 'bottom',
    route: '/admin/models',
    matchPrefixes: ['/admin/models'],
  },
  {
    id: 'admin-finish',
    title: 'Тур завжди під рукою',
    description:
      'Тур завершено! За потреби ви завжди можете повторно запустити його кнопкою «Гід» у верхній панелі.',
    target: 'header-tour-btn',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

export const CURATOR_TOUR_STEPS = [
  {
    id: 'curator-welcome',
    title: 'Кабінет куратора ZROZUMILOAI',
    description:
      'Огляд інструментів викладача: тестування призначених курсів, керування базою знань RAG, аналітика звернень та робота із журналом чатів.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: [...CHAT_MATCH_PREFIXES, '/admin/workspaces', '/admin/chats'],
  },
  {
    id: 'curator-sidebar',
    title: 'Призначені workspace та пошук чатів',
    description:
      'У бічній панелі зібрані закріплені за вами workspace із моделями, а також швидкий пошук, перейменування й видалення діалогів.',
    target: 'sidebar-nav',
    placement: 'right',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'curator-chat',
    title: 'Тестування чату, RAG та експорт',
    description:
      'Перевіряйте якість відповідей у призначених курсах, переглядайте цитати RAG-документів, оцінки й експортуйте діалог у Markdown, текст або PDF.',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'curator-cabinet-entry',
    title: 'Вхід у «Кабінет куратора»',
    description:
      'Натисніть цю кнопку в нижній частині панелі, щоб перейти до керування призначеними курсами та аналітикою студентів.',
    target: 'sidebar-admin-btn',
    placement: 'right',
    route: null,
    matchPrefixes: [],
  },
  {
    id: 'curator-workspaces',
    title: 'Workspaces, RAG, FAQ та аналітика',
    description:
      'Редагуйте системний промпт, завантажуйте й переіндексуйте документи бази знань (RAG), налаштовуйте FAQ-підказки та відстежуйте прогалини знань.',
    target: 'workspaces-header',
    placement: 'bottom',
    route: '/admin/workspaces',
    matchPrefixes: ['/admin/workspaces'],
  },
  {
    id: 'curator-chats-info',
    title: 'Журнал чатів і handoff',
    description:
      'Переглядайте звернення з Web, Telegram та віджетів, позначайте запити «Покликати людину» як вирішені, запускайте LLM-аналіз і експортуйте датасети.',
    target: 'chats-info-header',
    placement: 'bottom',
    route: '/admin/chats',
    matchPrefixes: ['/admin/chats'],
  },
  {
    id: 'curator-finish',
    title: 'Профіль і повторний запуск гіда',
    description:
      'Тур завершено! У профілі можна змінити тему або пароль, а цей гід завжди доступний кнопкою «Гід» у шапці.',
    target: 'header-tour-btn',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

/**
 * Визначає профіль туру за прапорцями ролі користувача (пріоритет: admin > curator > user).
 * @param {{ isAdmin?: boolean, isCurator?: boolean }} [flags]
 * @returns {'admin' | 'curator' | 'user'}
 */
export function getTourRole({ isAdmin = false, isCurator = false } = {}) {
  if (isAdmin) {
    return 'admin';
  }
  if (isCurator) {
    return 'curator';
  }
  return 'user';
}

/**
 * Повертає набір кроків туру відповідно до ролі користувача.
 * Приймає рядок ролі, об'єкт { isAdmin, isCurator } або boolean (для зворотної сумісності).
 * @param {'admin' | 'curator' | 'user' | { isAdmin?: boolean, isCurator?: boolean } | boolean} [roleOrIsAdmin=false]
 */
export function getTourSteps(roleOrIsAdmin = false) {
  if (typeof roleOrIsAdmin === 'string') {
    if (roleOrIsAdmin === 'admin') return ADMIN_TOUR_STEPS;
    if (roleOrIsAdmin === 'curator') return CURATOR_TOUR_STEPS;
    return USER_TOUR_STEPS;
  }
  if (roleOrIsAdmin && typeof roleOrIsAdmin === 'object') {
    return getTourSteps(getTourRole(roleOrIsAdmin));
  }
  return roleOrIsAdmin ? ADMIN_TOUR_STEPS : USER_TOUR_STEPS;
}

/**
 * Перевіряє, чи відповідає поточний pathname маршруту кроку.
 * Кроки з route === null не вимагають переходу.
 * @param {string} pathname
 * @param {object | null} step
 */
export function doesPathMatchStep(pathname, step) {
  if (!step || !step.route) {
    return true;
  }
  const prefixes = Array.isArray(step.matchPrefixes) && step.matchPrefixes.length > 0
    ? step.matchPrefixes
    : [step.route];

  return prefixes.some((prefix) => {
    if (prefix === '/') {
      return pathname === '/';
    }
    if (prefix.endsWith('/')) {
      return pathname.startsWith(prefix);
    }
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  });
}

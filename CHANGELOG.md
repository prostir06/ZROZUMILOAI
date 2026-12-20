# Changelog

Усі суттєві зміни проєкту документуються в цьому файлі (формат [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/)).

## [Unreleased]

### Added
- **OpenAPI 3 (`drf-spectacular`)**: інтерактивна документація API на `/api/schema/`, `/api/docs/`, `/api/redoc/`, уніфікований формат помилок і опційна пагінація списків.
- **RAG та Golden QA**: український нечіткий пошук `pg_trgm` у гібридному пошуку (RRF) та management-команда `python manage.py run_golden_eval` для регресійної оцінки.
- **Доступні сповіщення та діалоги (`Toast` + `ConfirmDialog`)**: `NotificationProvider`, `ToastContainer` і `ConfirmDialog` (`role="alertdialog"`) із заміною всіх `window.alert` / `window.confirm`.
- **Playwright E2E у реальному Chromium**: конфігурація `frontend/playwright.config.js`, тести авторизації/RBAC, SSE-стрімінгу, embed-віджета та адмінки, а також окремий `e2e` job у GitHub Actions CI.
- **CI/CD посилення**: додано `pip-audit` для перевірки вразливостей у `backend/requirements.txt`, `backend-postgres` (PostgreSQL + pgvector + Redis) та `compose` smoke-перевірку.

### Changed
- **Frontend архітектура і продуктивність**: винесено хуки `useWorkspaceChats` і `useChatWorkspaceModel`, додано `jsconfig.json`, оптимізовано чанки (`ChatPage.jsx` lazy-loaded без дублювання статичного імпорту, throttling markdown під час стрімінгу).
- **Backend продуктивність**: усунуто N+1 запити у workspaces, додано стрімінг CSV-експорту аналітики, виправлено таймзону `today`, відкладено видалення файлів до `on_commit`.

### Security
- Закрито всі 122 Dependabot-алерти: оновлено `Django` (`5.2.20`), `djangorestframework` (`3.18.3`), `requests` (`2.33.1`), `cryptography` (`50.0.2`), `python-dotenv` (`1.2.4`), `pypdf` (`6.21.4`), `vite` (`^6.4.6`), `vitest` (`^4.1.12`), `cross-spawn` (`>=7.1.1`) та `semver` (`6.3.2`).
- Посилено перевірки завантажень RAG, налаштувань проксі та прав доступу.

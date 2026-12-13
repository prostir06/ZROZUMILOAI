# Дизайн «Тесту RAG-пошуку» (RAG Playground) у Workspaces

**Date:** 2026-12-13
**Status:** Approved for Implementation
**Scope:**
- Backend (`0` міграцій БД): [document_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/document_views.py), [urls.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/urls.py)
- Frontend (`0` нових пакетів): [workspaces.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/api/workspaces.js), `frontend/src/pages/workspaces/RagPlayground.jsx`, [DocumentsRagSection.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/DocumentsRagSection.jsx), [WorkspaceModal.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/WorkspaceModal.jsx), [tables.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/tables.css) (або `analytics.css`)
- Tests: `backend/workspaces/tests/test_rag_playground_api.py` (або розширення `test_curator_role.py` / `test_documents_api.py`), `frontend/src/pages/workspaces/RagPlayground.rtl.test.jsx`

---

## 1. Мета та межі рішення

Надати адміністраторам і кураторам інструмент миттєвої діагностики бази знань RAG у картці редагування workspace: ввести пробне питання й одразу побачити топ-K знайдених фрагментів документів, їхній `score` і джерело **без** запуску генерації LLM.

### Межі (Non-Goals / YAGNI)
- Без міграцій БД і без збереження історії тестових запитів.
- Без запуску LLM-відповіді (для цього існує веб-чат).

---

## 2. Backend API (`POST /api/workspaces/<int:workspace_id>/rag-search/`)

- **View:** `WorkspaceRagSearchView(APIView)` у [document_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/document_views.py), маршрут `path('<int:workspace_id>/rag-search/', WorkspaceRagSearchView.as_view(), name='workspace_rag_search')` у [urls.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/urls.py).
- **Доступ:** `permission_classes = (IsAdminOrCurator,)` + `workspace = get_manageable_workspace_or_404(request.user, workspace_id)` (адмін — будь-який workspace, куратор — лише призначений йому, чужий workspace — `404`, студент — `403`).
- **Валідація вхідних даних:**
  - `payload = request.data if isinstance(request.data, dict) else {}`
  - `query`: обов'язковий непорожній рядок (`str`), обрізаний `.strip()`; якщо порожній або довший за `1000` символів — `400 Bad Request` (`{'error': 'Введіть тестовий запит (до 1000 символів)'}`).
  - `top_k`: опціональне ціле число (відкидаємо `bool`!); за замовчуванням `settings.RAG_TOP_K`, обмежене діапазоном `1..20`; невалідне значення (наприклад `'abc'`) — `400 Bad Request` (`{'error': 'top_k має бути цілим числом від 1 до 20'}`).
- **Виконання:**
  - Засікає `time.perf_counter()`, викликає `search_workspace_context(workspace, query, top_k=top_k)`.
  - Нормалізує кожен результат у:
    ```python
    {
        'document_name': item.get('document_name') or item.get('source') or 'Джерело',
        'chunk_index': item.get('chunk_index'),
        'score': round(float(item.get('score') or 0.0), 4),
        'content': item.get('content') or '',
    }
    ```
  - Повертає `200 OK`:
    ```json
    {
      "query": "...",
      "top_k": 5,
      "search_source": "internal",
      "elapsed_ms": 42,
      "results": [...]
    }
    ```
  - Помилки перехоплюються (`except Exception as exc:`), логуються через `logger.exception` і повертають `500` (`{'error': 'Не вдалося виконати тестовий пошук RAG'}`).

---

## 3. Frontend UI (`RagPlayground.jsx` + інтеграція)

### 3.1. API (`frontend/src/api/workspaces.js`)
- `testWorkspaceRagSearch(workspaceId, { query, topK = 5 })`:
  - `POST /workspaces/${workspaceId}/rag-search/` із `{ query, top_k: topK }`.
  - При `!response.ok` парсить помилку через `safeJson(response, {})` та кидає `Error(error.error || error.detail || 'Не вдалося виконати тестовий пошук RAG')`.

### 3.2. Компонент `frontend/src/pages/workspaces/RagPlayground.jsx`
- **Пропи:** `{ workspaceId }`
- При зміні `workspaceId` автоматично скидає `query`, `response`, `error`, `searching` (і скасовує застарілі відповіді через `requestSeqRef`).
- **Розмітка (HTML5 + CSS3, 0 inline `style={{...}}`):**
  - Заголовок `Тест RAG-пошуку` та короткий опис (`Перевірте, які фрагменти бази знань знаходить пошук без запуску LLM.`).
  - Форма `<form className="rag-playground__form" onSubmit={handleSearch}>`:
    - `<input type="search" className="rag-playground__input" placeholder="Введіть тестовий запит…" aria-label="Тестовий запит RAG" maxLength={1000} ... />`
    - `<select className="select rag-playground__topk" aria-label="Кількість фрагментів" value={topK} ...>` (`3`, `5`, `10`).
    - `<button type="submit" className="btn btn--primary btn--sm" disabled={searching || !query.trim()}>{searching ? 'Пошук…' : 'Перевірити пошук'}</button>`
  - При помилці: `<div className="alert alert--error" role="alert">{error}</div>`.
  - Після запиту:
    - Зведення `.rag-playground__summary`: `Знайдено ${results.length} · ${elapsed_ms} мс · джерело: ${search_source}`.
    - Якщо `results.length === 0`: `<p className="empty-state">Нічого не знайдено — спробуйте інше формулювання або перевірте індексацію документів.</p>`.
    - Якщо є результати: `<ol className="rag-playground__list">` із картками `.rag-playground__item`:
      - Заголовок: назва документа (`<strong>`), опційний бейдж `Чанк #N` (якщо `chunk_index !== null && chunk_index !== undefined`), бейдж релевантності (`score <= 1 ? Math.round(score * 100) : Math.round(score)` + `%`).
      - Текст чанка `.rag-playground__content`.

### 3.3. Інтеграція
- [WorkspaceModal.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/WorkspaceModal.jsx) передає `workspaceId={editingId}` у `<DocumentsRagSection />`.
- [DocumentsRagSection.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/DocumentsRagSection.jsx) рендерить `<RagPlayground workspaceId={workspaceId} />` (коли `workspaceId` заданий) одразу під таблицею документів.
- Чисті CSS3-класи `.rag-playground*` у [analytics.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/analytics.css) (який вже підключений у `main.jsx`), адаптовані під Light, Dark і OLED теми.

---

## 4. Верифікація
- **Backend:** `backend/workspaces/tests/test_rag_playground_api.py` (admin, curator, чужий workspace 404, student 403, порожній/довгий `query` 400, невалідний `top_k` 400, обмеження `top_k` у `1..20`, `500` при помилці пошуку) + `ruff check` + `manage.py test workspaces`.
- **Frontend:** `frontend/src/pages/workspaces/RagPlayground.rtl.test.jsx` (пошук і рендер результатів/score/чанка, порожній стан, помилка API, скидання при зміні `workspaceId`), `npm run lint`, `npm test`, `npm run build`.

# RAG Playground Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати в картку редагування workspace блок «Тест RAG-пошуку» (RAG Playground) для адміністраторів і кураторів, який повертає топ-K знайдених фрагментів документів, `score` і час пошуку без запуску LLM.

**Architecture:** Backend додає `WorkspaceRagSearchView` (`POST /api/workspaces/<id>/rag-search/`, `IsAdminOrCurator` + `get_manageable_workspace_or_404`) поверх існуючого `search_workspace_context`. Frontend додає `api.testWorkspaceRagSearch`, ізольований компонент `RagPlayground.jsx` усередині `DocumentsRagSection.jsx` і стилі `.rag-playground*` в `analytics.css`.

**Tech Stack:** Django REST Framework, React 18, CSS3 custom properties, Vitest + React Testing Library.

## Global Constraints
- **0 міграцій БД**, **0 нових пакетів**.
- PEP 8 (`ruff check --no-cache .` = 0 помилок), ESLint (`eslint src --max-warnings=0` = 0 попереджень), HTML5/CSS3 (без inline `style={{...}}` у новому коді).

---

### Task 1: Backend `POST /api/workspaces/<workspace_id>/rag-search/` Endpoint & Tests

**Files:**
- Modify: `backend/workspaces/document_views.py`
- Modify: `backend/workspaces/urls.py`
- Create: `backend/workspaces/tests/test_rag_playground_api.py`

- [ ] **Step 1:** Create failing tests in `backend/workspaces/tests/test_rag_playground_api.py` covering admin access, curator access to own workspace, curator 404 on unassigned workspace, student 403, empty/too-long `query` 400, invalid/boolean `top_k` 400, clamping `top_k` to `1..20`, normalized result payload (`document_name`, `chunk_index`, `score`, `content`, `elapsed_ms`, `search_source`), and 500 on unexpected error.
- [ ] **Step 2:** Implement `WorkspaceRagSearchView` in `backend/workspaces/document_views.py` and register `'<int:workspace_id>/rag-search/'` in `backend/workspaces/urls.py`.
- [ ] **Step 3:** Run `ruff check --no-cache .` and `manage.py test workspaces.tests.test_rag_playground_api`.

---

### Task 2: Frontend `RagPlayground.jsx`, API Method, Integration & Tests

**Files:**
- Modify: `frontend/src/api/workspaces.js`
- Create: `frontend/src/pages/workspaces/RagPlayground.jsx`
- Create: `frontend/src/pages/workspaces/RagPlayground.rtl.test.jsx`
- Modify: `frontend/src/pages/workspaces/DocumentsRagSection.jsx`
- Modify: `frontend/src/pages/workspaces/WorkspaceModal.jsx`
- Modify: `frontend/src/styles/analytics.css`

- [ ] **Step 1:** Create failing RTL tests in `frontend/src/pages/workspaces/RagPlayground.rtl.test.jsx` covering search submit with custom `topK`, rendering results with score `%` / chunk index / summary, empty state, API error alert, and resetting state when `workspaceId` changes.
- [ ] **Step 2:** Add `testWorkspaceRagSearch(workspaceId, { query, topK })` in `frontend/src/api/workspaces.js`, create `RagPlayground.jsx`, wire `workspaceId={editingId}` through `WorkspaceModal.jsx` -> `DocumentsRagSection.jsx`, and add clean CSS3 styles `.rag-playground*` in `frontend/src/styles/analytics.css`.
- [ ] **Step 3:** Run `npm run lint`, `npm test`, and `npm run build` from `frontend/`.

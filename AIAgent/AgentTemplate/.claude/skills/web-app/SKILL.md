---
name: web-app
description: Use when a task builds or fixes a web application, REST API, dashboard or frontend (React/Vite/Next.js, FastAPI/Flask/Django, Node/Express), including local run, tests, auth, database and deployment notes.
---

# Web application workflow

Reference: `knowledge/web/webapp-patterns.md`. Check `memory/RELEVANT-LESSONS.md` first.

## Choose a stack that fits (record the reason in PLAN.md)
| Need | Default |
|---|---|
| API + data/ML in Python | FastAPI + Pydantic + SQLAlchemy/SQLModel + SQLite (dev) / PostgreSQL |
| Simple internal dashboard for data | Streamlit or Dash (fastest), or FastAPI + small React page |
| Rich frontend | React + Vite + TypeScript; component library (MUI / shadcn) |
| Full-stack JS | Next.js (App Router) or Express + React |
Use what the operator asked for or what exists in `task/inputs/` first.

## Build
1. Scaffold with the official tool (`npm create vite@latest`, `pip install fastapi uvicorn`),
   pin versions (`package-lock.json`, `requirements.txt`).
2. Data model and API contract first (OpenAPI from FastAPI, or a typed client).
3. Configuration from environment variables / `.env.example` (never commit real `.env`).
4. Validation on the server for every input; consistent error responses; CORS only for the
   real frontend origin.
5. Auth when users exist: hashed passwords (argon2/bcrypt) or the company SSO; role checks on
   the server, not only by hiding buttons.
6. UI: loading, empty and error states for every data view; responsive layout; accessible labels.

## Verify (all must run in the verify stage)
- Backend tests: pytest + httpx `TestClient` (or supertest) for each endpoint incl. errors.
- Frontend: `npm run build` must pass with no type errors; component tests (Vitest + Testing
  Library) for key logic; one end-to-end smoke test (Playwright) when there is a UI flow.
- Start the app, call `GET /health` (add one) and the main flow with real HTTP requests;
  check the browser console for errors when a UI exists.
- Security quick check: no secrets in the repo, SQL via ORM/parameters, output escaping,
  dependency audit (`npm audit --omit=dev`, `pip-audit` when available).

## UI test and design review (stage U)
After delivery the engine runs a headless UI test: drive every page/flow with Playwright, save
numbered screenshots + `manifest.json` in the folder the prompt names, fix console/network errors.
The operator approves the design from the screenshots (LINE or PC) or answers per screenshot
number; then change styles centrally and capture everything again.
See `knowledge/web/ui-testing-playwright.md`.

## Deliver
README section in DELIVERY.md: prerequisites, install, configure (.env), run dev, run tests,
build/production run, default ports, sample users (test only), known limitations.

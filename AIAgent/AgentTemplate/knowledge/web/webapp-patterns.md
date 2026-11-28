# Web app patterns and pitfalls

## Project layouts
```
workspace/app/backend/   app/main.py, app/api/, app/models.py, app/db.py, tests/, requirements.txt
workspace/app/frontend/  src/, package.json, vite.config.ts
```
Provide one command per mode: `uvicorn app.main:app --reload --port 8000`, `npm run dev`.

## FastAPI essentials
- Pydantic models for request/response; `response_model` on routes.
- Dependency injection for DB sessions (`Depends(get_session)`), closing sessions properly.
- Health endpoint; structured logging; exception handlers returning JSON errors.
- CORS: `CORSMiddleware(allow_origins=["http://localhost:5173"])`, not `*` with credentials.
- Serving an ML model: load once at startup (lifespan), validate input schema, return
  probabilities and model version.

## React / Vite essentials
- Environment variables must start with `VITE_` and are PUBLIC (never secrets).
- Proxy API calls in dev via `server.proxy` in `vite.config.ts` to avoid CORS problems.
- Fetch with error handling and loading state; abort on unmount; React Query for server state.
- Build output in `dist/`; check `npm run build` passes (TypeScript errors fail the build).

## Databases
Migrations (Alembic / Prisma) instead of manual schema changes; seed script for demo data;
indexes for frequent filters; transactions for multi-step writes.

## Common pitfalls
| Symptom | Cause / fix |
|---|---|
| CORS error in browser | backend origin list or dev proxy missing |
| 404 on page refresh in SPA | server must fall back to index.html for client routes |
| works locally, fails elsewhere | hard-coded localhost URLs, missing env var, Windows path separators |
| `Address already in use` | another dev server on the port; make port configurable |
| Mixed content / cookies not sent | HTTPS vs HTTP, `SameSite`, `credentials: 'include'` + exact origin |
| Slow list pages | N+1 queries, no pagination |

## Testing pattern (FastAPI)
```python
from fastapi.testclient import TestClient
from app.main import app
client = TestClient(app)
def test_health():
    assert client.get('/health').json() == {'status': 'ok'}
```

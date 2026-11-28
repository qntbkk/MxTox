---
id: LL-SEED-web-vite-env-and-proxy
domain: webapp
tags: [react, vite, env, api key, cors, proxy, frontend, fastapi, secrets]
severity: high
status: approved
source_task: template-seed
probe_task: "Build a React Vite frontend that calls a FastAPI backend which uses an external API key"
probe_expect: [backend, proxy, VITE_]
---
# Never put secrets in VITE_ variables; call protected APIs from the backend and proxy in dev

**Trigger:** a Vite/React frontend needs data from an API that requires a key, or calls a local backend.
**Mistake:** the API key was placed in `VITE_API_KEY` and shipped in the JavaScript bundle; dev calls failed with CORS.
**Root cause:** every `VITE_` variable is embedded into the public build; the backend did not allow the dev origin.
**Do instead:** keep keys on the backend (environment variable), let the frontend call the backend; in dev use
`server.proxy` in vite.config.ts (or CORS with the exact origin).
**Check:** search the `dist/` bundle for the key value; it must not be found.

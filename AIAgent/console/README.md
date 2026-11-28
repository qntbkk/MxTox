# AIAgent Console

Local web console for the AIAgent template, built with **Next.js 15** and **Siemens iX 5** (public
classic theme). Start it from the hub with `.\Console.ps1` (http://localhost:3100, 127.0.0.1 only).

## How it works

```text
Browser ── pages (polling every 2 s) ──> Next.js route handlers (Node)
                                            │ start/stop whitelisted actions: AGENT.ps1 -Run|-Hold -Web
                                            │ read  .agent\state.json, ask.json, events.jsonl, console.log
                                            │ write .agent\answer.json   (same reply texts as LINE)
                                            ▼
                                   PowerShell engine (AgentTemplate\script\Agent.psm1)
```

- **Questions/reviews:** the engine writes `.agent\ask.json` (`id`, `kind`: questions, review, ui-review,
  release, pause, stage-paused, hold, text; `screens`, `summary`). The page renders the matching form and
  posts `{ askId, text }`; the server writes `.agent\answer.json`. The engine ignores answers with an old id.
- **Run control:** `.agent\web-run.json` holds the PowerShell PID; Stop kills that process tree.
- **Safety:** only the actions in `lib/hub.ts` `ACTIONS` can be started; write requests from other origins
  are refused; files are served only from inside the task folder (no `.env`, `.dat`, `config.local.json`).

## Code

| Path | Content |
|---|---|
| `lib/hub.ts` | Find task folders, read state, start/stop the engine, answers, live log, files |
| `lib/guard.ts` | Cross-site request guard |
| `app/api/tasks/...` | Route handlers |
| `app/page.tsx` | Dashboard |
| `app/tasks/[id]/page.tsx` | Task workspace |
| `components/AskPanel.tsx` | Forms for every kind of question or review |
| `components/ActivityLog.tsx`, `Shell.tsx`, `ui.tsx` | Live log, iX application frame, small shared parts |
| `e2e/` | Playwright end-to-end test with the fake agent |

## Develop and test

```powershell
.\Console.ps1 -Dev            # from the hub: hot reload on http://localhost:3100
cd console; npx tsc --noEmit  # type check
npx playwright test           # end-to-end: builds a scratch task with the fake agent, no tokens
```

Run `npx next build` before the end-to-end test (it uses the production server on port 3199).
Environment variables: `AGENT_HUB` (hub folder), `AGENT_TASK_DIRS` (extra task folders, `;`-separated,
default `C:\AgentTasks`), `AGENT_DATA_DIR` (isolated key/LINE settings, tests only).

# AgentTemplate: one folder = one task

Created by `New-Task.ps1` in the hub (`C:\Tony\RootCode\AIAgent`). Claude Code does the work
through your LLM gateway (same settings as MendixAppTemplate). This folder is its whole world:
instructions (`CLAUDE.md`), skills (`.claude\skills`), knowledge and lessons (`knowledge\`),
the task (`task\`), the result (`workspace\`, `DELIVERY.md`) and the memory (`memory\`).

## Commands

```powershell
.\AGENT.ps1 -Run                 # plan -> build -> verify -> UI review -> guide + final test, then waits until you say done
.\AGENT.ps1 -SendScreens         # send the latest UI test result + screenshots to LINE again (no tokens)
.\AGENT.ps1 -Hold                # wait for your feedback (PC or LINE): done | fix ... | change ... | ui | guide
.\AGENT.ps1 -Run -Through P      # only plan
.\AGENT.ps1 -Run -Headless       # unattended: no questions (assumptions go to memory\decisions.md)
.\AGENT.ps1 -Feedback "..."      # quick defect report -> fix round
.\AGENT.ps1 -FixDefects          # all files in .\defects
.\AGENT.ps1 -Enhance [-Request "..."]   # change requests
.\AGENT.ps1 -UiReview            # headless UI test + screenshots to LINE/PC for design approval
.\AGENT.ps1 -RefreshMemory       # rewrite memory\TASK-MEMORY.md + RESUME.md
.\AGENT.ps1 -Learn               # send approved lessons to the template now
.\AGENT.ps1 -Context             # rebuild memory\RELEVANT-LESSONS.md (no tokens)
.\AGENT.ps1 -Status | -CostReport | -Interactive
.\AGENT.ps1 -TestEndpoint | -SetupLine | -TestLine | -TestLineAgent | -LineOff
.\AGENT.ps1                      # menu
```

## Stages

| Stage | What the agent does | Your part |
|---|---|---|
| P Plan | reads the task, inputs, lessons and skills; writes `memory\PLAN.md` with measurable acceptance criteria | answer questions; approve the plan |
| B Build | implements in `workspace\`, runs everything step by step, writes checks | nothing (auto-approved with `approve: plan-and-delivery`) |
| V Verify | re-runs all checks from clean, self-review against lessons, writes `DELIVERY.md` | nothing (auto-approved with `approve: plan-and-delivery`) |
| U UI test and review (web apps) | starts the app, drives every page/flow headless (Playwright), saves numbered screenshots in `screens\run-N\`, fixes console/network errors | look at the images in LINE (or `O` to open the folder): `approve`, or `2 make the header blue` per screenshot; it adjusts and sends a new set |
| G Guide + final test | writes `USER-GUIDE.md`/`.html`, follows it step by step as the final acceptance test (`release\FINAL-TEST.md`, `RELEASE-NOTES.md`), screenshots every step; the result, HOW TO START and the screenshots are sent automatically | approve the release |
| (open session) | sends the final test result + quick start, then waits | `done`, or `fix ...` / `change ...` / `ui` / `guide` |
| D1, D2... | defect rounds: reproduce, root cause, fix, regression check, **lesson** | approve the round; approved lessons teach the template |
| E1, E2... | enhancement rounds | approve |
| M | memory refresh | - |

At a question, review or pause, you can answer at the keyboard or in LINE, whichever comes
first. Ctrl+C or `S` stops safely; the same command continues. Claude conversations are archived
in `.agent\sessions` and restored on resume. If a conversation is gone, the agent continues
from `memory\`.

## task.json

| Key | Default | Meaning |
|---|---|---|
| `task_name` | set by New-Task | name in messages and reports |
| `domain` | `auto` | `altair`, `ml`, `dl`, `webapp`, `python`, `data`, `general`: boosts matching lessons |
| `mode` | `guided` | `headless` = never asks |
| `approve` | `plan-and-delivery` | `all` = review every stage, `none` = never |
| `max_euro` / `step_euro` | 20 / 5 | total budget / cap per agent run (pauses, resumable) |
| `through` | `G` | last stage for `-Run` |
| `web_research` | `true` | allow WebSearch/WebFetch (only after local knowledge) |
| `model` / `effort` | config default | per-task override |
| `learn_to_template` | `true` | send approved lessons to the template |
| `app_wrapper` | `auto` | `START.ps1` launcher (+ run panel when the product has no UI); `web`, `cli`, `none` |
| `ui_review` | `auto` | `auto` = when the plan says the task has a web UI (or domain `webapp`); `always`; `never` |
| `ui_max_screens` | 10 | screenshots per UI test run |
| `ui_viewports` | `desktop` | `desktop`, `mobile` or `desktop,mobile` |

PC settings (gateway, model, Claude/Python/Node/Altair paths) are in `script\config.local.json`,
written by `script\Setup.ps1`. The API key and LINE settings are stored DPAPI-encrypted in
`%LOCALAPPDATA%\AIAgent\` for your Windows user only. Neither is ever stored in the task folder.

UI review re-runs automatically after every approved defect or enhancement round when the task has
a web UI, so you always approve the design you will get. Approved screens are listed in
`screens\APPROVED.md`. Images reach LINE through the relay Worker; update it once as described in
`docs\LINE-Setup.md` ("Screenshots in LINE").

Every delivery has `START.ps1` in this folder: `.\START.ps1` starts the product, `-Check` tests it,
`-Stop` stops it. The full guide with all scenarios is the README of the template hub.

# AIAgent: Self-Improving Task Agent Template

AIAgent turns a written task into a finished, documented, tested product. It covers software in
any language, machine learning and deep learning, Altair AI Studio processes, data work and web
applications. The work is done by Claude Code through your LLM gateway. You take part only at
decision points, at the PC or in LINE.

Every delivery contains:

| Part | What you get |
|---|---|
| The product | `workspace\`: code, models, Altair processes, web apps, tests |
| One-command launcher | `START.ps1` in the task folder: sets up, starts, checks (`-Check`) and stops (`-Stop`) everything |
| A way to use it | The product's own UI; or, for an Altair process, model or script, a small **run panel** web page |
| User manual | `USER-GUIDE.md` / `USER-GUIDE.html`: how to start and use every feature, with screenshots |
| Final acceptance test | `release\FINAL-TEST.md`: the manual followed step by step, PASS/FAIL per step |
| Release message | Sent **automatically** at the end (PC + LINE): final test result, how to start, screenshots |

You can work in PowerShell, or in the **web console** (`.\Console.ps1`, Siemens iX design, runs
locally at http://localhost:3100). Both drive the same engine and LINE works with either.

The task stays open until you reply **`done`**. Approved lessons from your feedback improve the
template, so later tasks don't repeat the same mistakes.

---

## Contents

1. [Overview: the whole process](#1-overview-the-whole-process)
2. [What you receive automatically (PC and LINE)](#2-what-you-receive-automatically-pc-and-line)
3. [Scenarios at a glance](#3-scenarios-at-a-glance)
4. [Scenarios step by step](#4-scenarios-step-by-step)
   - [A. One-time setup of a PC](#a-one-time-setup-of-a-pc)
   - [B. New task: from request to release](#b-new-task-from-request-to-release)
   - [C. Web application task](#c-web-application-task)
   - [D. Altair AI Studio task](#d-altair-ai-studio-task)
   - [E. Machine learning, deep learning, data or script task](#e-machine-learning-deep-learning-data-or-script-task)
   - [F. Test the release and report problems (task still open)](#f-test-the-release-and-report-problems-task-still-open)
   - [G. Report problems later (task closed or from files)](#g-report-problems-later-task-closed-or-from-files)
   - [H. Change requests and new features](#h-change-requests-and-new-features)
   - [I. Stop, resume, come back months later](#i-stop-resume-come-back-months-later)
   - [J. Unattended (headless) run](#j-unattended-headless-run)
   - [K. Upgrade an older task folder](#k-upgrade-an-older-task-folder)
   - [L. Template learning, benchmark and new topics](#l-template-learning-benchmark-and-new-topics)
   - [M. Web console (browser instead of PowerShell)](#m-web-console-browser-instead-of-powershell)
5. [Troubleshooting](#5-troubleshooting)
6. [Appendix A: all commands](#appendix-a-all-commands)
7. [Appendix B: replies at the PC and in LINE](#appendix-b-replies-at-the-pc-and-in-line)
8. [Appendix C: configuration](#appendix-c-configuration)
9. [Appendix D: folders and files](#appendix-d-folders-and-files)

---

## 1. Overview: the whole process

```text
 ┌─────────────────────────── A. ONE-TIME SETUP (per PC) ───────────────────────────┐
 │ Setup.ps1 -> New-Task (check folder) -> -TestEndpoint -> -SetupLine -> -TestLine │
 │ -> -TestLineAgent (no-token rehearsal on your phone)                             │
 └──────────────────────────────────────────┬───────────────────────────────────────┘
                                            v
 B. NEW TASK   New-Task.ps1 -Name X -Domain <topic>   ->  edit task\00-TASK.md + task\inputs\
                                            |              -> .\AGENT.ps1 -Context (pre-flight)
                                            v
 .\AGENT.ps1 -Run
 ┌──────────────────────────────────────────────────────────────────────────────────┐
 │ P  PLAN    agent asks questions ............................ YOU: answer          │
 │            memory\PLAN.md (criteria, approach, wrapper) .... YOU: approve plan    │
 │ B  BUILD   product + START.ps1 (+ run panel), tests ........ automatic            │
 │ V  VERIFY  clean re-run, START.ps1 -Check, DELIVERY.md ..... automatic            │
 │ U  UI TEST (web UI or run panel): headless screenshots                           │
 │            -> LINE: UI TEST RESULT + images ................ YOU: approve or       │
 │               (loop until approved)                               "2 make ..."    │
 │ G  RELEASE USER-GUIDE.md/.html, follows it as FINAL TEST,                         │
 │            screenshots of every guide step                                        │
 │            -> LINE: FINAL RELEASE + HOW TO START + images .. YOU: approve         │
 └──────────────────────────────────────────┬───────────────────────────────────────┘
                                            v
 OPEN SESSION (waits for you, PC or LINE)  <──────────────────────────────┐
   you test: .\START.ps1  +  USER-GUIDE.html                              │
   reply  fix <problem>    -> D round: reproduce, fix, regression test,   │
                              lesson -> YOU approve -> new UI screens ->  │
                              new guide + final test -> release message ──┤
   reply  change <request> -> E round (same path) ─────────────────────────┤
   reply  ui / guide       -> repeat screenshots / guide + final test ─────┘
   reply  done             -> task closed
                                            |
                                            v  approved lessons (background)
 TEMPLATE  Learn.ps1 -> lesson checks -> BENCHMARK GATE -> git commit -> next New-Task inherits it
```

The stages run in this order. If something stops (budget, network, your `S`), the same command
continues where it stopped.

| Stage | Agent does | You do |
|---|---|---|
| **P** Plan | Reads the task, inputs, lessons and skills; writes `memory\PLAN.md` with measurable criteria and the launcher/UI plan | Answer questions; approve the plan |
| **B** Build | Builds the product, `START.ps1` and (if needed) the run panel; tests every step | Nothing |
| **V** Verify | Clean re-run of all checks; starts it with `START.ps1`; writes `DELIVERY.md` | Nothing (the engine requires `START.ps1` before going on) |
| **U** UI test | Drives every page headless, captures numbered screenshots | Approve the design, or comment per screenshot |
| **G** Release | Writes the user manual, follows it step by step as the final test, screenshots each step | Approve the release |
| Open session | Waits | `fix …`, `change …`, `ui`, `guide`, or `done` |
| **D1, D2…** / **E1, E2…** | Defect / change rounds; writes lessons | Approve each round |

---

## 2. What you receive automatically (PC and LINE)

You never have to run a command to *get* results. They are sent when each step finishes:

| When | Message (PC window + LINE) | Images | The agent then waits for |
|---|---|---|---|
| A stage has questions | Questions Q1, Q2 … | — | Your answers |
| Plan ready | Plan summary | — | `approve` / `feedback …` |
| UI test finished (each run) | **UI TEST RESULT**: flows tested, PASS/FAIL, issues | All screenshots, numbered | `approve` / `2 <change>` / `feedback …` |
| Release finished (each run) | **FINAL RELEASE**: final test n/n PASS, **HOW TO START**, documents | Screenshots of the guide steps | `approve` / `3 <change>` / `feedback …` |
| After the release is approved | "Released and stays open" | — | `done` / `fix …` / `change …` / `ui` / `guide` |
| Paused (budget, rate limit, error) | Reason | — | `continue` / `wait …` / `budget …` / `stop` |
| Every 30 min while working | Heartbeat with the last action | — | — |

Images in LINE need the relay Worker from this template (scenario A, step 6).

---

## 3. Scenarios at a glance

| # | Scenario | Main commands |
|---|---|---|
| A | One-time setup of a PC | `Setup.ps1`, `New-Task.ps1`, `-TestEndpoint`, `-SetupLine`, `-TestLine`, `-TestLineAgent` |
| B | New task from request to release | `New-Task.ps1`, edit `00-TASK.md`, `-Context`, `-Run` |
| C | Web application | as B; design review of screenshots in stage U |
| D | Altair AI Studio | as B with `-Domain altair`; run panel; licence check |
| E | ML / DL / data / script | as B; run panel for the model or pipeline |
| F | Test the release, report problems while the task is open | `.\START.ps1`; replies `fix …` / `done` |
| G | Report problems later or from files | `-Feedback "…"`, `-FixDefects`, `-Hold` |
| H | Change requests | `change …`, `-Enhance` |
| I | Stop, resume, come back later | `-Run`, `-Hold`, `-Status`, `-RefreshMemory` |
| J | Unattended run | `-Run -Headless` |
| K | Upgrade an older task folder | `Update-Task.ps1` |
| L | Template learning, benchmark, new topics | `Learn.ps1`, `Benchmark.ps1`, `Install-LearnSchedule.ps1` |
| M | Web console: run, answer and review in the browser | `Console.ps1` |

---

## 4. Scenarios step by step

Hub commands run in `C:\Tony\RootCode\AIAgent`. Task commands run inside the task folder.

### A. One-time setup of a PC

Do this once per PC and Windows user. Only step 4 costs tokens (less than EUR 0.01).

**1. Check prerequisites.** Claude Code, Git Bash and git are required; Python, Node.js and
Altair AI Studio are optional, depending on the topic. Every required line must show `[OK]`.

```powershell
cd C:\Tony\RootCode\AIAgent
```
```powershell
.\AgentTemplate\script\Setup.ps1
```

If Altair AI Studio is installed in another folder, set `"altair_home"` in
`AgentTemplate\script\config.local.json`.

**2. Check the template itself.** Expected: `GATE: OK` and `All self-tests passed.`

```powershell
.\Benchmark.ps1
```
```powershell
.\AgentTemplate\script\tests\Test-Agent.ps1
```

**3. Create a check task folder.**

```powershell
.\New-Task.ps1 -Name SetupCheck -Domain general
```
```powershell
cd C:\AgentTasks\SetupCheck
```

**4. Test the LLM gateway and save the API key.** Answer **Y** to reuse the key saved by
MendixAppTemplate, or paste it; answer **Y** to save it encrypted. Expected: `PASS: /v1/messages answered 'OK'`.

```powershell
.\AGENT.ps1 -TestEndpoint
```

**5. Connect LINE.** Answer **Y** to reuse the ICX bot and relay, or enter the token, relay URL and
relay token (new LINE account: `AgentTemplate\docs\LINE-Setup.md` parts A–C).

```powershell
.\AGENT.ps1 -SetupLine
```

**6. Check that LINE can carry images.** Reply in LINE when asked. It must end with
`Relay Worker supports screenshots` and an **"AIAgent image test"** picture in the chat. If it
says `IMAGES NOT SENT … old version`, open the Worker in Cloudflare, choose **Edit code**, paste
`AgentTemplate\line-relay\worker.js`, click **Deploy**, then repeat this step.

```powershell
.\AGENT.ps1 -TestLine
```

**7. Rehearse the whole flow on your phone (no tokens).** A stand-in agent goes through every stop:
1. answer its two questions (`Q1 …` new line `Q2 …`);
2. `approve` the plan;
3. **UI TEST RESULT + 2 images**, then `approve`;
4. **FINAL RELEASE + HOW TO START + 3 images**, then `approve`;
5. `done`.

It must end with `DEMO PASSED`.

```powershell
.\AGENT.ps1 -TestLineAgent
```

**Readiness checklist:**
- [ ] Setup all `[OK]`
- [ ] Benchmark `GATE: OK`
- [ ] `-TestEndpoint` PASS
- [ ] `-TestLine` showed the test image
- [ ] `-TestLineAgent` showed `DEMO PASSED`

### B. New task: from request to release

**1. Create the task folder.** Use a short name; folders stay under `C:\AgentTasks`.

```powershell
cd C:\Tony\RootCode\AIAgent
```
```powershell
.\New-Task.ps1 -Name ChurnAltair -Domain altair
```
```powershell
cd C:\AgentTasks\ChurnAltair
```

**2. Describe the task in `task\00-TASK.md`.** The result depends mostly on this file:

| Section | Write |
|---|---|
| Goal | What must exist and who uses it |
| Deliverable | What you receive (process, model, app, report) and **how users will use it** |
| Inputs | Each file in `task\inputs\` and its meaning |
| Acceptance criteria | Measurable PASS/FAIL checks (e.g. "AUC ≥ 0.80 on a held-out test set") |
| Constraints | Tools/versions, out of scope |

Put the input files in `task\inputs\`. Never include passwords, keys or real personal data.

**3. Check `task.json`.** Mostly the budget; see [Appendix C](#appendix-c-configuration) for the rest.

```powershell
notepad .\task.json
```

**4. Pre-flight check (no tokens).** Open `memory\RELEVANT-LESSONS.md`: it must list lessons and
knowledge relevant to your task. If not, add keywords (tools, problem type) to `00-TASK.md`.

```powershell
.\AGENT.ps1 -Context
```

**5. Run.** The window shows the agent's progress. Answer at the PC or in LINE, whichever is easier
(see [Appendix B](#appendix-b-replies-at-the-pc-and-in-line)):

1. **Questions**, then **plan review**: reply `approve`.
2. Build and verify run on their own (heartbeat in LINE every 30 min).
3. **UI TEST RESULT + screenshots** arrive: `approve`, or one line per screenshot, e.g. `2 make the header blue`.
4. **FINAL RELEASE** arrives: final test result, HOW TO START and screenshots: `approve`.
5. The task stays open: continue with scenario F.

```powershell
.\AGENT.ps1 -Run
```

**6. What you have now.**

| File | Use |
|---|---|
| `START.ps1` | Start the product: `.\START.ps1`; stop: `.\START.ps1 -Stop`; self-check: `.\START.ps1 -Check` |
| `USER-GUIDE.html` / `.md` | How to use every feature (give this to users) |
| `release\FINAL-TEST.md`, `release\RELEASE-NOTES.md` | Proof that the guide works; what's included |
| `release\screens\`, `screens\APPROVED.md` | Final and approved UI screenshots |
| `DELIVERY.md` | Technical details and verification evidence |
| `COST-REPORT.md` | Cost per stage |

### C. Web application task

As scenario B, with `-Domain webapp`:

```powershell
.\New-Task.ps1 -Name VisitorLog -Domain webapp
```

Specifics:
- In `00-TASK.md`, list the pages, the main flows and the users. Optional: `ui_viewports` `"desktop,mobile"` in `task.json`.
- **Stage U (design review):** every UI test run sends the result and all screenshots. Reply per
  screenshot number, one line each:
  ```text
  2 make the header petrol green
  4 the table is cut off on mobile
  ```
  The agent changes the design, captures everything again and sends the new set. This repeats until you reply `approve`.
- Repeat the design review at any time (sends automatically, costs tokens):
  ```powershell
  .\AGENT.ps1 -UiReview
  ```

### D. Altair AI Studio task

As scenario B, with `-Domain altair`:

```powershell
.\New-Task.ps1 -Name ChurnAltair -Domain altair
```

Specifics:
- The agent builds the `.rmp` process **and** a run panel. `START.ps1` opens a web page where the
  user picks the input file, runs the process in Altair batch mode and sees the result tables.
  The user manual explains both the run panel and opening the process in the Studio GUI.
- **Licence:** batch runs need a reachable Altair licence. If the licence server can't be reached,
  the run panel shows that in plain words and `DELIVERY.md` lists it as an open point. Check the licence
  before starting a large task.
- `task.json` `"app_wrapper": "cli"` gives a text menu instead of a web page; `"none"` delivers only the process.

### E. Machine learning, deep learning, data or script task

As scenario B, with `-Domain ml`, `dl`, `data` or `python`:

```powershell
.\New-Task.ps1 -Name SensorAnomaly -Domain ml
```

Specifics:
- The run panel lets users score new data with the trained model (upload a file, see predictions and
  charts, download the results). The manual explains the input format.
- Acceptance criteria should name the metric and the baseline (e.g. "PR-AUC ≥ 0.6 vs 0.08 baseline").
- For a library or code-only task with no user, set `"app_wrapper": "none"` in `task.json`.

### F. Test the release and report problems (task still open)

After the release is approved, the agent waits. Test the product the way a user would:

```powershell
.\START.ps1
```

Follow `USER-GUIDE.html`. Then reply at the PC or in LINE:

| You found | Reply | What happens next |
|---|---|---|
| A problem | `fix the count is 0 when the video is MOV` | Defect round: the agent reproduces, fixes, adds a test, writes a lesson; you **approve the round**; new UI screenshots arrive (approve), then the updated guide and final test arrive (approve); then it waits again |
| A wish | `change add an Excel export of the events` | Same path as an enhancement round |
| Want screenshots again | `ui` | New UI test run, result and images sent |
| Want guide + final test again | `guide` | New release run, result and images sent |
| Answer later | `stop` | Task stays open; continue with `.\AGENT.ps1 -Hold` |
| All good | `done` | Task closed; approved lessons go to the template |

Stop the product when you're finished testing:

```powershell
.\START.ps1 -Stop
```

**Write good problem reports.** Give the steps, what you expected, and the exact error text. The
more precise the report, the better the fix and the lesson.

### G. Report problems later (task closed or from files)

**Quick, one problem:**

```powershell
.\AGENT.ps1 -Feedback "Uploading a MOV file shows 'unsupported type' although MOV is allowed"
```

**Several problems with attachments:**
1. Copy `defects\_TEMPLATE-defect.md` once per problem, e.g. `defects\DEF-001-mov-upload.md`.
2. Fill in the steps, expected and actual result (paste the exact error); add `DEF-001-screenshot.png` or logs.
3. Run:

```powershell
.\AGENT.ps1 -FixDefects
```

The round runs, you approve it, the UI screenshots and the release (guide + final test) are refreshed
and sent, and the task waits for you again. To wait without reporting anything new (for example to
reply `done`):

```powershell
.\AGENT.ps1 -Hold
```

**Review the lessons when you approve a round.** Read `memory\lessons\LL-*.md`. A good lesson has a
general rule, a concrete "Do instead" step, and a `probe_task` that describes a *different* task.
Check whether the template accepted it:

```powershell
Get-Content .\.agent\learn-report.md
```

If it was rejected, edit the lesson as the report suggests, then send it again:

```powershell
.\AGENT.ps1 -Learn
```

### H. Change requests and new features

While the task is open, reply `change <request>`. Later, use one of these:

```powershell
.\AGENT.ps1 -Enhance -Request "Add an Excel export of the crossing events"
```

or put files in `enhancements\` (template `_TEMPLATE-change.md`), then:

```powershell
.\AGENT.ps1 -Enhance
```

### I. Stop, resume, come back months later

| Situation | Command |
|---|---|
| Stopped during a stage (`S`, Ctrl+C, closed window, budget, network) | `.\AGENT.ps1 -Run` continues where it stopped |
| Task released and waiting, window was closed | `.\AGENT.ps1 -Hold` |
| Task closed with `done`, want to continue | `.\AGENT.ps1 -Hold` (reopens), or `-Feedback` / `-Enhance` |
| See where it stands (no tokens) | `.\AGENT.ps1 -Status` |
| Files were changed by hand | `.\AGENT.ps1 -RefreshMemory` |
| Send the last screenshots again (no tokens) | `.\AGENT.ps1 -SendScreens` |

The memory lives in the folder: `memory\TASK-MEMORY.md`, `RESUME.md`, the decisions and the archived
conversations. Months later the agent continues from it.

### J. Unattended (headless) run

No questions and no reviews: assumptions are written to `memory\decisions.md` and stages are approved
automatically. Screenshots and the release message are still sent to LINE. The session doesn't stay open.

```powershell
.\AGENT.ps1 -Run -Headless
```

Use it for well-specified tasks. Afterwards, review `DELIVERY.md` and the release; then reopen the
task with `-Hold` if you want to give feedback.

### K. Upgrade an older task folder

Task folders keep the engine they were created with. To give an older one the newest features
(launcher rule, release message, open session and so on), run this in the hub:

```powershell
.\Update-Task.ps1 -Path C:\AgentTasks\ObjectDetectionCouting
```

- It keeps `workspace\`, `memory\`, `defects\`, `screens\`, `release\`, the state and the costs.
- It replaces the engine, prompts, skills and knowledge; the old files go to `.agent\upgrade-backup-<time>\`.
- On the next `.\AGENT.ps1 -Run`, only the new or unfinished stages run.
- `-All` upgrades every registered task folder.

### L. Template learning, benchmark and new topics

**Automatic:** when you approve a round, its lessons go to the template in the background. Each
lesson is validated, deduplicated, checked by the benchmark gate, then committed to git.

```powershell
.\Learn.ps1 -DryRun
```
```powershell
.\Benchmark.ps1
```
```powershell
.\Install-LearnSchedule.ps1
```

`BENCHMARK-REPORT.md` shows the trend. **Passed** = the number of proven capabilities (it grows);
**index** = the weighted pass rate (stays at 100).

**Adding a new topic** (for example OCR or SAP):
1. Add reference notes to `AgentTemplate\knowledge\<topic>\*.md` (one `##` section per subject).
2. Optionally add a skill in `AgentTemplate\.claude\skills\<topic>\SKILL.md`.
3. Add test cases to `benchmarks\cases\<topic>.json`, e.g. `{ "id": "...", "domain": "...", "task": "...", "expect": ["..."] }`.
4. Record the run, then commit:

```powershell
.\Benchmark.ps1 -Record -Note "added OCR topic"
```
```powershell
git add -A; git commit -m "Add OCR topic"
```

---

### M. Web console (browser instead of PowerShell)

The console is a local web page (Next.js + Siemens iX) that does what the PowerShell window does:
start and stop the agent, answer its questions, review screenshots and the release, and keep the
task open until you click **Done**. It drives the same `AGENT.ps1` engine, so PowerShell, LINE and
the browser can be mixed. The first answer counts, wherever it comes from.

**1. Start the console** (the first start installs and builds it, 2-5 minutes; later starts take seconds):

```powershell
cd C:\Tony\RootCode\AIAgent
```
```powershell
.\Console.ps1
```

The browser opens http://localhost:3100. The console only listens on this PC (127.0.0.1).

**2. Dashboard.** Every task folder (from `New-Task.ps1` or in `C:\AgentTasks`) is a card with its
status (*Waiting for you*, *Working*, *Stopped in …*, *Released*, *Closed*), the stage dots
P·B·V·U·G and the cost against the budget. Tasks waiting for you are highlighted and sorted first.

**3. Task page.** Open a card:

| Area | What you do there |
|---|---|
| Buttons | **Run / continue** (same as `-Run`), **Wait for my feedback** (`-Hold`), **Stop** |
| Stage timeline | Which stage is running or waiting, cost per stage, defect/change rounds |
| "Your action" panel | Appears whenever the agent waits: question forms; Approve / Feedback; screenshot gallery with a comment box per image; release with final test, HOW TO START and screenshots; open-session form (report a problem, request a change, re-test UI, re-run guide, **Done**) |
| Deliverables | Links to the user guide, final test, release notes, delivery notes, plan, cost report; how to start the product |
| Live activity | The engine output as it runs (what the PowerShell window would show) |
| Messages | Everything the agent sent you (the same messages go to LINE) |

**4. Typical flow:** create the task (`New-Task.ps1`, then edit `task\00-TASK.md`, scenario B steps
1-4), open it in the console, click **Run**, then answer in the panel each time it lights up. After the
release, test the product (`.\START.ps1` in the task folder, `USER-GUIDE.html` linked under
Deliverables) and use the open-session form until you click **Done**.

**5. Stop the console:**

```powershell
.\Console.ps1 -Stop
```

Agents that are running keep running; start the console again to follow them.

**Good to know:**
- Runs started in a PowerShell window are shown on the dashboard, but their live output stays in that window.
- Creating tasks, the settings page (gateway, LINE) and the template pages (benchmark, lessons) come in
  the next console phases; until then use the PowerShell commands of scenarios A, B and L.
- The console uses the public Siemens iX theme. The official Siemens Brand theme (with Siemens Sans and the
  logo) can be switched on if you have access to the internal package.

---

## 5. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "…cannot be loaded… not digitally signed" | Run `.\AgentTemplate\script\Setup.ps1` (it clears the download mark) |
| `-TestEndpoint` fails with 401/403 | Wrong key: run it again and enter a new one |
| `-TestEndpoint` fails with 404 | Set `api_base_url` / `auth_header` in `config.local.json` |
| No images in LINE, message says "IMAGES NOT SENT" | Old relay Worker: paste the new `worker.js` (A.6), then `-TestLine` must show the test image |
| A LINE reply is ignored | ICX polled the same relay at that moment: answer again |
| LINE messages stopped | `%LOCALAPPDATA%\AIAgent\notify-errors.log`; run `-SetupLine` again |
| Stage paused `budget` / `totalcap` | Reply `budget 30` (or `R` at the PC), or raise `max_euro` in `task.json` |
| Stage paused `ratelimit` / `transient` | Wait (`W` / `wait 15`) and continue; nothing is lost |
| Stage paused `noresult` | `C` continue, or `F` give instructions |
| "START.ps1 is missing" during verify/release | The engine sent the agent back to build the launcher (automatic, up to 2 tries) |
| `.\START.ps1` fails on another PC | It prints the missing prerequisite; install it and start again |
| Altair batch run fails with a licence error | The licence server is unreachable: fix the licence, then reply `guide` (re-runs the final test) |
| UI test `blocked` | Playwright's browser download (≈150 MB) was blocked: set `HTTPS_PROXY` and reply `continue` |
| Learn: "uncommitted changes in AgentTemplate/knowledge" | Commit or discard your manual template edits first |
| Task folder created before a template change | Scenario K: `.\Update-Task.ps1 -Path <folder>` |
| Console: "Node.js was not found" | Install Node.js LTS, then `.\Console.ps1` again |
| Console: page does not open / old version after an update | `.\Console.ps1 -Rebuild`; logs in `.hub\console.log` |
| Console: "No usable API key" in Live activity | Run `.\AGENT.ps1 -TestEndpoint` once in PowerShell in that task folder and save the key |
| Stage paused "no result file" although the agent finished | The result JSON was invalid (e.g. unescaped `\` in paths); the engine now repairs it: just Run / continue |

Logs: `.agent\logs\` (agent runs), `.hub\learn.log` (template learning), `%LOCALAPPDATA%\AIAgent\notify-errors.log` (LINE).

---

## Appendix A: all commands

### A.1 Hub commands (`C:\Tony\RootCode\AIAgent`)

| Command | Purpose | Parameters |
|---|---|---|
| `.\New-Task.ps1 -Name <Name>` | Create a task folder from the template and register it | `-Domain auto\|altair\|ml\|dl\|webapp\|python\|data\|general` (ranks that domain's lessons higher) · `-Destination <folder>` (default `C:\AgentTasks`) · `-Open` (Explorer) |
| `.\Update-Task.ps1 -Path <folder>` | Upgrade a task folder to the current engine; work and state kept, old files backed up | `-All` (every registered task) |
| `.\Learn.ps1` | Send approved lessons of all registered tasks to the template (validated, deduplicated, benchmark-gated, committed) | `-Project <folder>` · `-DryRun` (change nothing) · `-Live` (also real-agent questions, costs tokens) · `-Quiet` (log only) |
| `.\Benchmark.ps1` | Measure the template; compare with the last accepted run | `-Record [-Note <text>]` (save; refused on regression) · `-Gate` (exit 1 on regression; git hook) · `-SelfTest` (include the engine self-test) · `-Live [-MaxLive <n>]` (grade real agent answers, costs tokens) |
| `.\Install-LearnSchedule.ps1` | Daily background learning (Windows scheduled task, current user) | `-At <HH:mm>` (default 18:00) · `-Remove` |
| `.\Console.ps1` | Start the web console at http://localhost:3100 (installs and builds on first start) and open it | `-Stop` (stop the server; agents keep running) · `-Rebuild` (after updating the console) · `-Dev` (hot reload for console development) · `-NoBrowser` · `-Port <n>` |
| `.\AgentTemplate\script\Setup.ps1` | Detect prerequisites, write `config.local.json`, unblock scripts | — |
| `.\AgentTemplate\script\tests\Test-Agent.ps1` | Offline engine test (fake agent, mocked LINE): all stages, reviews, rounds, release, open session, relay Worker | — |
| `.\hub\tests\Test-Hub.ps1` | Offline learning-loop test on a scratch hub | — |
| `cd console; npx playwright test` | Browser end-to-end test of the console with the fake agent (no tokens) | — |

### A.2 Task commands (`.\AGENT.ps1 …` inside a task folder)

| Command | Purpose | Tokens |
|---|---|---|
| *(no option)* | Menu with all actions | — |
| `-Run` | Run or continue P → B → V → U → G, then wait for your feedback until `done` | Yes |
| `-Run -Through P\|B\|V\|U\|G` | Stop after that stage (no open session unless it is `G`) | Yes |
| `-Run -Headless` | Unattended: no questions or reviews, assumptions recorded; results still sent | Yes |
| `-Hold` | Wait for your feedback (PC or LINE): `done`, `fix …`, `change …`, `ui`, `guide`; reopens a closed task | Only for fixes/changes |
| `-Feedback "<text>"` | Create a defect report from the text and run a defect round | Yes |
| `-FixDefects` | Defect round for all open files in `defects\` | Yes |
| `-Enhance [-Request "<text>"]` | Enhancement round for `enhancements\` files or the given text | Yes |
| `-UiReview` | New UI test run; result + screenshots sent; design review loop | Yes |
| `-SendScreens` | Send the last UI test result and screenshots again | No |
| `-RefreshMemory` | Rewrite `memory\TASK-MEMORY.md` and `RESUME.md` | Few |
| `-Learn` | Send this task's approved lessons to the template now | No |
| `-Context` | Rebuild `memory\RELEVANT-LESSONS.md` (pre-flight check) | No |
| `-Status` | Stages, status, costs, budget | No |
| `-CostReport` | Write `COST-REPORT.md` | No |
| `-Interactive` | Interactive Claude Code session in the task folder | Yes |
| `-TestEndpoint` | Check the gateway and model; save the API key | < EUR 0.01 |
| `-SetupLine` | Connect LINE (or reuse the ICX settings) and round-trip test | No |
| `-TestLine` | Round-trip test + relay image check + one test image | No |
| `-TestLineAgent` | Full rehearsal on your phone with a stand-in agent | No |
| `-LineOff` | Turn LINE off for this Windows user | No |
| `-Web` | Used by the web console: answers come from the browser (and LINE) instead of the keyboard | — |

`-Headless` can be combined with `-Run`, `-Feedback`, `-FixDefects`, `-Enhance` and `-UiReview`.

**Menu keys:** `R` run · `H` wait for feedback · `W` UI review · `D` defect round · `E` change round ·
`Y` refresh memory · `L` send lessons · `X` rebuild relevant lessons · `I` interactive ·
`C` cost report · `T` test endpoint · `N` set up LINE · `Q` quit.

### A.3 Delivered product (`START.ps1` in a task folder)

| Command | Purpose |
|---|---|
| `.\START.ps1` | First-time setup if needed, start every part, open the app / run panel |
| `.\START.ps1 -Check` | Self-check (health and a small sample run): PASS/FAIL |
| `.\START.ps1 -Stop` | Stop everything it started |

---

## Appendix B: replies at the PC and in LINE

| Situation | PC keys | LINE replies |
|---|---|---|
| Questions | type the answers, empty line to send | `Q1 <answer>` (new line) `Q2 <answer>` · `answer <text>` · `stop` |
| Plan / round review | `A` approve · `F` feedback · `S` stop | `approve` · `feedback <text>` · `stop` |
| UI test review | `A` · `F` · `O` open folder · `S` | `approve` · `<no.> <change>` one per line · `feedback <text>` · `stop` |
| Release review | `A` · `F` · `O` open the guide · `S` | `approve` · `<no.> <change>` · `feedback <text>` · `stop` |
| Open session | `D` done · `F` fix · `E` change · `U` UI again · `G` guide again · `S` later | `done` · `fix <problem>` · `change <request>` · `ui` · `guide` · `stop` |
| Paused | `C` continue · `W` wait 15 min · `R` raise budget · `L` leave | `continue` · `wait <min>` · `budget <EUR>` · `stop` |
| Any time it waits | — | `status` |

Every answer is logged in `memory\decisions.md`; LINE answers are marked "(via LINE)". Only the LINE
user registered with `-SetupLine` can answer.

---

## Appendix C: configuration

### C.1 `task.json` (per task)

| Key | Default | Meaning |
|---|---|---|
| `task_name` | set by New-Task | Name in messages and reports |
| `domain` | `auto` | `altair`, `ml`, `dl`, `webapp`, `python`, `data`, `general`: ranks matching lessons higher |
| `mode` | `guided` | `headless` = never asks (same as `-Headless`) |
| `approve` | `plan-and-delivery` | Reviews: `plan-and-delivery` (plan, UI, release), `all` (every stage), `none` |
| `max_euro` / `step_euro` | 20 / 5 | Total budget / maximum per agent run; pauses when reached |
| `through` | `G` | Last stage of `-Run` |
| `app_wrapper` | `auto` | `auto` = START.ps1 + run panel when the product has no UI · `web` = always a web UI · `cli` = START.ps1 with a text menu · `none` = no launcher (code-only tasks) |
| `ui_review` | `auto` | `auto` = when the product (or run panel) has a web UI · `always` · `never` |
| `ui_max_screens` | 10 | Screenshots per UI test / release |
| `ui_viewports` | `desktop` | `desktop`, `mobile`, `desktop,mobile` |
| `web_research` | `true` | Web search allowed (only after local knowledge) |
| `model` / `effort` | empty | Per-task override of the PC defaults |
| `learn_to_template` | `true` | Send approved lessons to the template |

### C.2 `script\config.local.json` (per PC, written by Setup)

| Key | Meaning |
|---|---|
| `api_base_url`, `auth_header` | LLM gateway and its auth header (`auto`, `x-api-key`, `bearer`) |
| `model`, `effort` | Default model and effort |
| `claude`, `bash`, `python_dir`, `node_dir`, `altair_home` | Tool locations |
| `price_usd_per_mtok`, `usd_to_eur` | Cost calculation |
| `max_turns`, `transient_retries`, `notify_heartbeat_minutes` | Run limits; LINE heartbeat interval |

### C.3 Secrets (per Windows user, encrypted with DPAPI)

`%LOCALAPPDATA%\AIAgent\llm-key.dat` (API key) · `%LOCALAPPDATA%\AIAgent\notify.dat` (LINE token,
relay, your LINE user ID). They are never stored in task folders or git.

---

## Appendix D: folders and files

### D.1 Hub `C:\Tony\RootCode\AIAgent`

| Path | Content |
|---|---|
| `New-Task.ps1`, `Update-Task.ps1`, `Learn.ps1`, `Benchmark.ps1`, `Install-LearnSchedule.ps1` | Hub commands |
| `AgentTemplate\` | The template copied into every task: engine, prompts, skills (`.claude\skills`), knowledge and lessons (`knowledge\`), LINE relay Worker |
| `benchmarks\`, `BENCHMARK-REPORT.md` | Benchmark cases, results, history, trend |
| `hub\` | Hub module, git pre-commit hook, tests |
| `Console.ps1`, `console\` | Web console launcher and its Next.js + Siemens iX source (`console\README.md`) |
| `.hub\` (not in git) | Task registry, learning state and logs |

### D.2 Task folder `C:\AgentTasks\<Name>`

| Path | Owner | Content |
|---|---|---|
| `AGENT.ps1`, `task.json` | You | Task command and settings |
| `task\00-TASK.md`, `task\inputs\` | You | The request and its inputs |
| `START.ps1` | Agent | One-command launcher of the delivered product |
| `workspace\` | Agent | Product source, run panel, tests, outputs |
| `USER-GUIDE.md` / `.html` | Agent | User manual (verified by the final test) |
| `release\` | Agent | `FINAL-TEST.md`, `RELEASE-NOTES.md`, `screens\` (guide-step screenshots) |
| `screens\run-N\`, `screens\APPROVED.md` | Agent / you | UI test screenshots and the approved set |
| `DELIVERY.md`, `COST-REPORT.md` | Agent | Technical delivery notes; costs |
| `defects\`, `enhancements\` | You | Problem reports and change requests (`fixed\`, `done\`, round reports) |
| `memory\` | Agent | Task memory, plan, decisions, relevant lessons, `lessons\` |
| `knowledge\`, `.claude\`, `CLAUDE.md` | Template | Knowledge, skills and standing instructions |
| `.agent\` | Engine | State, prompts, results, logs, conversations, learn report, upgrade backups |

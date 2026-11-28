# MendixAppTemplate: one folder = one Mendix app

A clean, pre-configured template for generating **one** Mendix 11.12.6 application with AI
(mxcli + mxcli-project-toolkit + Claude Code through the Siemens LLM gateway). It is separate
from the Predictive Maintenance and IT Support Ticket work.

```text
C:\Apps\AssetRegister\              <- your copy of this template (one copy per app)
  ICX.ps1                           <- the only command
  app.json                          <- run settings
  requirements\                     <- YOU put the documents here
  defects\                          <- QA puts defects here after generation (step 8)
  enhancements\                     <- change requests / new features later on (step 9)
  COST-REPORT.md                    <- tokens and EUR per stage and per agent run (always up to date)
  manual\                           <- USER MANUAL + QA test guide (USER-MANUAL.md / .html, screenshots, test data)
  mxapps\                           <- the GENERATED Mendix app, directly in this folder:
    AssetRegister.mpr                  open / run / stop this app
    deployment\AssetRegister.mda       the package
    docs\marketplace.md                Marketplace modules / custom widgets the agent used
    widgets-src\                       source of custom pluggable widgets (if any were built)
    docs\APP-MEMORY.md                 the project memory: start here when you come back
    qa\defects\round-N\                defects of each QA round + the agent's results
    qa\changes\round-N\                change requests of each enhancement round + results
    .icx\                              logs, decisions, state; sessions\ = archived AI conversations
```

The app goes **directly** into `mxapps\` (no extra subfolder), so the paths stay short.

---

## Step-by-step

### Step 1: Copy the template (once per new app)

```powershell
Copy-Item C:\Tony\RootCode\MendixVibe\MendixAppTemplate C:\Apps\AssetRegister -Recurse
cd C:\Apps\AssetRegister
```

Keep the folder short (`C:\Apps\<Name>`). Mendix refuses file paths over 259 characters.

### Step 2: One-time checks (first copy on this PC only)

```powershell
.\script\Setup.ps1          # every line [OK]
.\ICX.ps1 -TestEndpoint     # LLM key check (< EUR 0.05); answer y to save the key encrypted
.\ICX.ps1 -SetupMarketplace # Mendix token: lets the agent install Marketplace modules and widgets
```

**Mendix Marketplace token (recommended).** Without it the agent can't download modules such as
the Email Connector. It lists them as manual steps instead. To create the token:
1. Open https://user-settings.mendix.com/ → **Developer Settings** → **Personal Access Tokens** → **New Token**.
2. Name it `ICX` and tick **only** `mx:marketplace-content:read`. Create it and copy it.
3. Run `.\ICX.ps1 -SetupMarketplace` and paste it. ICX checks it with Mendix and stores it encrypted
   for your Windows user, the same way as the LLM key. It is never written to the project, and the
   agent gets it only as an environment variable.

With no token, put the `.mpk` files in `requirements\10-marketplace\` instead (see the `_HOW-TO.md` there).

### Step 3: Put your documents in `requirements\`

Each folder has a `_HOW-TO.md` that explains what goes in it. Those help files are **not** sent
to the AI. Replace the example text, or add Word/Excel/PDF/images next to it.

| Folder | Put in | Most important |
|---|---|---|
| `00-START-HERE.md` | Fill in the "Package facts" table | Purpose, Demo/POC/Production, out of scope |
| `01-business-requirements\` | BRD: goal, roles, scope in/out, business rules with examples | **Scope out**, **rules with examples** |
| `02-functional-design\` | FDS: entities and attributes, status model, pages PG-01…, rules FR-01…, security matrix, navigation | Pages with columns and buttons; security matrix |
| `03-technical-requirements\` | TRS: platform, integrations (+ contract files), data loading, security, NFRs | What users see when an integration is down |
| `04-mockups\` | One image per page: `PG-01-overview.png` | Biggest saver of tokens and rework |
| `05-theme\` | Change the values in `theme-tokens.css`; optional logo or style guide | Brand colours, font |
| `06-data\` | CSV/JSON/XLSX, one file per entity, headers = attribute names | No real personal data |
| `07-reference\` | Optional: old system code, screenshots, manuals | Empty for a new app |
| `08-agent-skills\` | Your team's standards for the AI (see "AI agents" below) | Names start with `app-` |
| `09-acceptance\` | AC-01… Given/When/Then + demo users | Every important flow has an AC |
| `10-marketplace\` | Optional: `.mpk` modules/widgets you want used (+ `packages.md` saying what for) | Only needed without a Mendix token |

If documents disagree, the AI uses this order: BRD > FDS > TRS > mockups > theme > reference.
If they still conflict, it asks you.

### Step 4: Check `app.json` (optional)

| Key | Default | Meaning |
|---|---|---|
| `app_name` | set by step 5 | Name of the app and the `.mpr` |
| `mode` | `guided` | `guided` = asks you when needed · `headless` = never asks, records assumptions |
| `interview_mode` | `assist` | `steering` = asks everything · `assist` = important only · `auto` = never |
| `auto_start_stages` | `true` | The next stage starts by itself |
| `approve` | `hard-gates` | You review stages 0, 3, 4, 5. Stages P, 1, 2 and 6 continue when their gate passes |
| `max_euro` | `60` | Total budget; ICX pauses (resumable) when reached |
| `through` | `"6"` | Stop after this stage (`"4"` = design only) |
| `package` / `run_app` | `true` / `true` | Build the `.mda`, then start the app at the end |
| `marketplace` | `true` | The agent may search and install Mendix Marketplace modules and widgets (needs the token from step 2) |
| `custom_widgets` | `true` | When no widget fits, such as a graph or network visualization, the agent may build a pluggable widget (React, npm) and read docs.mendix.com and github.com/mendix |

Budget guide (measured: a complexity 5/10 app cost EUR 24.48):

| Complexity | Set `max_euro` |
|---|---|
| 1–2 simple CRUD | 20 |
| 3–4 workflow app | 40 |
| 5 one module + integration + dashboards | 60 |
| 6–7 multi-module | 200 |

### Step 5: Run the ONE command

```powershell
.\ICX.ps1 -Project AssetRegister
```

What happens:
1. **Checks:** the LLM key (Enter = use the saved key), and that `requirements\` is filled in (it warns if it still looks like the empty template).
2. **Workspace** (no tokens, 5–10 min): `mxapps\AssetRegister.mpr` is created, with git, the toolkit, your documents and your `app-*` skills.
3. **Stages P → 6** run one after another. You are needed only for:
   - **questions:** type the answers here and send them with an **empty line**, or reply in LINE;
   - **reviews of stages 0, 3, 4, 5:** `A` approve · `F` feedback · `G` gate again · `I` talk to the agent · `S` stop, or reply in LINE;
   - **limits:** `C` continue · `W` wait · `K` key · `M` model · `R` budget · `L` leave paused.
4. **User manual** (automatic): the agent writes the manual and QA test guide in `manual\` (step 7b).
5. **Memory hand-over** (automatic): `mxapps\docs\APP-MEMORY.md` for later maintenance.
6. **Package** `mxapps\deployment\AssetRegister.mda`, then the app **starts** at http://localhost:8080.

Stop any time (`S` or Ctrl+C). Run **the same command** again to continue exactly where it stopped.

### Step 6: Start, stop and use the app

All of these run from the copy folder (`C:\Apps\AssetRegister`):

```powershell
.\ICX.ps1 -RunApp      # start mxapps\AssetRegister.mpr locally -> http://localhost:8080
.\ICX.ps1 -StopApp     # stop it
.\ICX.ps1              # menu: status, redo a stage, re-import documents, package, talk to the agent
```

- **Sign in:** the users are in `mxapps\docs\HANDOFF.md`.
- **Studio Pro:** stop the app first, then **Open App** → `C:\Apps\AssetRegister\mxapps\AssetRegister.mpr`.
- **Changed a document?** `.\ICX.ps1` → `9` Re-import → `7` Redo from the first stage the change affects.
- **What did it cost?** Open `COST-REPORT.md` in the copy folder. It lists tokens and EUR per stage and
  for every agent run, and ICX rewrites it after each run. To rebuild it on demand, no tokens:
  `.\ICX.ps1 -CostReport`. The raw per-run figures are in `mxapps\.icx\cost-runs.csv`.

### Step 7 (recommended): Follow and answer from LINE

Set it up once with [docs/LINE-Setup.md](docs/LINE-Setup.md), then rehearse it at no token cost:

```powershell
.\ICX.ps1 -SetupLine        # connect LINE (once per PC and user)
.\ICX.ps1 -TestLineAgent    # answer + approve in LINE, see the command line continue
```

From then on, every `.\ICX.ps1 -Project …` sends you its progress and questions in LINE.

### Step 7b: User manual and QA test guide (written automatically)

At the end of generation, the agent writes the user manual and copies it to the copy folder's
`manual\`:

| File | For |
|---|---|
| `manual\USER-MANUAL.html` | Open in a browser, or print to PDF (Ctrl+P), and give it to QA and users |
| `manual\USER-MANUAL.md` | The same content as text, kept in git at `mxapps\docs\manual\` |
| `manual\img\` | One screenshot per page and role |
| `manual\test-data\` | Example import files in the exact format the app expects |

What the manual covers:
1. About the app and its roles.
2. **Getting started:** how to open the app, **sign in per role** (user name, password, start page)
   and navigation.
3. **Set-up data first:** the order in which master data must exist.
4. **Every feature, step by step:** fields with required/format/validation and an example value,
   buttons and when they show, status changes and notifications, screenshots.
5. Processes and statuses.
6. Imports, exports and reports.
7. Roles and permissions matrix.
8. **QA test guide:** clean test environment, a scenario table (positive and negative: empty
   fields, wrong formats, boundary values, wrong role, illegal status change) with expected
   messages, what's already automated, and how to report a defect.
9. Known limitations and configuration still needed.
10. Troubleshooting.

The agent walks every documented flow once in the running app, so steps aren't guesswork. Anything
it couldn't verify is marked UNVERIFIED. Every defect or enhancement round updates the manual for
what it changed. To rewrite the manual yourself (costs some tokens):

```powershell
.\ICX.ps1 -UserManual
```

### Step 8: QA defects → the agent fixes them (repeat per QA round)

1. QA tests the running app using `manual\USER-MANUAL.html` (section 8 is the test guide) and puts one file per defect in `defects\`, for example
   `DEF-001-login-fails.md` plus `DEF-001-screenshot.png`. Use `defects\_TEMPLATE-defect.md`, or
   a single `defects.xlsx`. Details are in `defects\_HOW-TO.md`.
2. From the copy folder:
   ```powershell
   .\ICX.ps1 -FixDefects
   ```
3. The agent handles each defect in turn: it reproduces the problem, fixes it, checks it on the
   running app, adds a regression test and makes a commit. Questions come to you at the PC or in LINE.
4. Review the round and reply `approve`, or `feedback DEF-003 still fails when …`.
5. ICX moves the fixed defects to `defects\fixed\round-N\` and writes `defects\_report-round-N.md`.
   It then rebuilds the package and restarts the app, so QA can retest.

Anything still in `defects\` is open: run `-FixDefects` again for the next round. Each round's
cost is shown in `COST-REPORT.md` as stage **D**.

### Step 9: Enhancements and new features (any time later)

1. Put one file per change request in `enhancements\`, for example `CR-001-excel-export.md` plus
   `CR-001-mockup.png`. Use `enhancements\_TEMPLATE-change.md`; details are in `enhancements\_HOW-TO.md`.
   For a quick request, type it instead:
   ```powershell
   .\ICX.ps1 -Enhance -Request "Add an Excel export button to the findings overview"
   ```
2. Otherwise run `.\ICX.ps1 -Enhance`. The agent reads the app memory, analyses the impact,
   builds and tests each request, and asks you when something is unclear.
3. Reply `approve` or `feedback …`. Done requests move to `enhancements\done\round-N\`, the
   report is `enhancements\_report-round-N.md`, and the app is rebuilt and restarted. The cost
   is shown as stage **E**.

### Coming back months later: the memory

The files hold the memory, so you don't need the old chat history:

| What | Where | Kept |
|---|---|---|
| App memory: purpose, modules, key decisions, Marketplace items and widgets, how to run and test, quality status, history, open questions | `mxapps\docs\APP-MEMORY.md` | in git |
| Current state and next actions | `mxapps\docs\progress\RESUME.md` | in git |
| Decisions (CONFIRMED / ASSUMED), your answers and approvals | `mxapps\PROJECT.md`, `mxapps\.icx\decisions.md` | in git |
| Every model change as a script, tests, round results | `mxapps\mdlsource\`, `tests\`, `qa\` | in git |
| AI conversations | `mxapps\.icx\sessions\` (archive) | on disk, not in git |

- **When the memory is written:**
  - At the end of generation, a short "memory hand-over" run (stage **M**) writes `APP-MEMORY.md`
    and corrects `RESUME.md`.
  - Every defect or enhancement round updates both files before it finishes.
  - After you change the app yourself (Studio Pro or menu 8), refresh them with
    `.\ICX.ps1 -RefreshMemory`. This costs a few tokens.
- **Conversations:** Claude Code deletes its own copies after about 30 days, and keeps them only
  for this PC and Windows user. ICX copies each conversation to `mxapps\.icx\sessions\` and
  restores it before resuming, so an interrupted step can continue months later. If a
  conversation is gone anyway, the agent continues from the memory files.
- **Moving the app to another PC:** copy the whole `C:\Apps\<Name>` folder. The archive goes with it.

---

## AI agents: what exists, and what you add

| Layer | What | Who provides it |
|---|---|---|
| Orchestrator | `ICX.ps1`: stages, budget, pause/resume, approvals, LINE | this template (no AI) |
| Stage agent | Claude Code, one session per stage | this template |
| Method and quality gates | `bin\gate-check.sh`, lint rules, stage skills | mxcli-project-toolkit (installed automatically) |
| Specialist subagents | ba-agent, architect-agent, mdl-agent, review-agent, test-agent, gate-agent | toolkit (installed automatically) |
| ICX skills | `icx-marketplace` (find, install and configure Marketplace content), `icx-widget-development` and subagent `icx-widget-builder` (build a pluggable widget from Mendix docs and the mendix/web-widgets examples), `icx-defect-fixing` (QA rounds), `icx-app-memory` (read and update docs\APP-MEMORY.md), `icx-user-manual` (user manual + QA test guide) | this template (installed into every app and refreshed at each stage) |
| **Your skills** | `requirements\08-agent-skills\skills\app-*\SKILL.md`: naming, security, theme mapping, integration patterns | **you** (3 examples included) |
| **Your subagents** | `requirements\08-agent-skills\agents\app-*.md`, e.g. the included UI fidelity reviewer | **you** |

Good next skills to write:
- `app-integration-patterns`: REST constants, error handler, logging;
- `app-security-review`: checks the access rules against the FDS matrix;
- `app-test-data`.

Keep each skill under about 150 lines, and write its `description` as "Use when …".

## Definition of ready (before step 5)

- [ ] `00-START-HERE.md` facts filled in; scope in and out explicit
- [ ] Every role is in the BRD and has a column in the FDS security matrix
- [ ] Every page has an id, a mockup or a clear description, and its columns and buttons
- [ ] Every integration has a contract file and "unavailable" behaviour
- [ ] Every business rule has an example; every important flow has an AC
- [ ] `max_euro` set from the budget guide
- [ ] No passwords, keys or real personal data in any document

## What is pre-configured (`script\config.example.json`)

| Setting | Value |
|---|---|
| LLM gateway / model | `https://llm.sdc.siemens.cloud` / `claude-sonnet-5-5`, effort medium |
| Mendix | 11.12.6; MxBuild and Java 21 from the standard install |
| mxcli / toolkit | shared copies in `C:\Tony\RootCode\MendixVibe\ICX\customcli`. On another PC, Setup offers to download them into this copy's `customcli\` (version-pinned, hash-checked) |
| App folder | `.\mxapps` itself (`app_in_apps_dir: true`): one app per copy |
| Requirements | `.\requirements` |

The engine is a copy of `C:\Tony\RootCode\MendixVibe\ICX`. After engine changes there, refresh the template with:

```powershell
C:\Tony\RootCode\MendixVibe\ICX\script\Update-Template.ps1 -Template C:\Tony\RootCode\MendixVibe\MendixAppTemplate
```

Offline self-test (no tokens): `.\script\tests\Test-ICX.ps1`.

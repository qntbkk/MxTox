# MxTox

Agent harness for building Mendix applications that match the user's input, with less rework.
Built on ideas from [mxcli-project-toolkit](https://github.com/MendixMau/mxcli-project-toolkit) (stages, gates, CONFIRMED/ASSUMED register, skills, review agents) and [mxcli](https://github.com/mendixlabs/mxcli).

| Folder | What |
|---|---|
| `AIAgent/` | Task engine (stages P/B/V/U/G/E/D), hub, web console, benchmark |
| `MendixAppTemplate/` | Mendix task template: ICX engine, requirements 00-10, agent skills, acceptance template |
| `harness/` | **New in 0.2**: accuracy gate (traceability), parallel lanes + limits, scheduled learning with approval, agent template, rules and skills |

## Harness commands
```
node harness/bin/mxtox.mjs trace <requirementsDir> [evidenceDir...]   # PASS 0 / FAIL 1 / PENDING 2
node harness/bin/mxtox.mjs limits [auto|N]                            # parallel agents for this PC
node harness/bin/mxtox.mjs lanes <limit> <Module...>
node harness/bin/mxtox.mjs learn [--budget N]                         # needs MXTOX_GITHUB_TOKEN (MxAgentic sets it from Settings)
node harness/bin/mxtox.mjs proposals | approve <id> | skip <id>
node harness/bin/mxtox.mjs release <major|minor|patch> [--dry] "note"  # branch + VERSION + CHANGELOG + merge main + tag
npm test
```
Update rule: every harness change = a version bump through `release`, merged to `main`. Learning proposals are never applied without the operator's approval.

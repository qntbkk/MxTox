---
name: icx-marketplace
description: "Use when a requirement needs a capability Mendix does not have out of the box (email sending, maps, charts, PDF, Excel import, SSO, workflow helpers, a widget) and you must decide between a Marketplace module/widget and building it. Covers the ICX policy (MENDIX_PAT, offline .mpk files), choosing a compatible version, installing, repairing and recording it."
---
# Mendix Marketplace in an ICX project

The full command reference is the toolkit skill `download-marketplace-content` (read the section
you need with `sed -n`). This skill adds the ICX rules and the decision.

## 1. Decide: is Marketplace the right answer?

Preference order (stop at the first that fits):
1. Built into the project's Mendix version / Atlas: data grid 2, gallery, combo box, charts in the
   project's widgets/, workflows (Mendix 11 has the workflow engine built in), task queues,
   REST/OData clients, scheduled events, validation. Check `widgets/` and
   `./mxcli.exe widget list -p <app>.mpr` before anything else.
2. Already in the project: modules under `modules/`, widgets under `widgets/`.
3. **Mendix Marketplace**, platform-supported or partner content first: e.g. Email Connector
   (sending mail through SMTP such as Gmail), Maps, Charts, Excel Importer, Documentation,
   Community Commons, Encryption, Workflow Commons, SAML/OIDC SSO.
4. A custom pluggable widget (skill `icx-widget-development`) only when 1-3 do not fit.

Write the decision in docs/marketplace.md (create it):

| Need | Choice | Content id | Version | Min Mendix | Why / alternatives rejected |
|---|---|---|---|---|---|

## 2. Access: check what this run is allowed to do

Read "Allowed downloads" in your stage prompt. Then:

```bash
./mxcli.exe auth status --json        # "valid": true -> online Marketplace works (token from MENDIX_PAT)
find source/documents -iname '*.mpk'  # packages the operator supplied (requirement folder 10-marketplace)
```

- Token valid: use the online commands below.
- No token: never try to log in or find credentials. Use a supplied `.mpk` if one matches.
  Otherwise record the item in docs/marketplace.md with status `MANUAL`, tell the operator in your
  result summary exactly what to get ("Email Connector, content id N, version X for Mendix
  11.12"), and build everything else. Code that needs the module waits for it; do not stub
  a fake replacement unless the operator asked for one.
- Never print, log, commit or copy the token. Never run `mxcli auth login` (it writes a file).

## 3. Find a compatible version (online)

```bash
./mxcli.exe marketplace search "email connector"
./mxcli.exe marketplace info <id>
./mxcli.exe marketplace versions <id> --min-mendix <project version>
```

The newest release usually needs the newest Studio Pro patch. Pick the newest version whose
MIN MENDIX is <= the project's Mendix version. The listing name is not the module name.

## 4. Install, repair, verify

```bash
git add -A && git commit -qm "checkpoint before <item>"        # local checkpoint (no push)
./mxcli.exe marketplace install <id> --version <x.y.z> -p <app>.mpr   # online
./mxcli.exe marketplace install --file <path/to/file.mpk> -p <app>.mpr   # supplied package
./mxcli.exe fix widgets -p <app>.mpr
./mxcli.exe fix design-properties -p <app>.mpr
./mxcli.exe docker check -p <app>.mpr
```

- Never use `mx module-import` (it converts the project storage format).
- Dependencies are not installed for you: read the check errors (`CommunityCommons.X`,
  `CE0462 widget not found`) and install the named module or widget next. The error count can go
  up before it goes down.
- Modules often need configuration: constants (SMTP host, port, account), an after-startup
  microflow, user-role mapping (module roles to project roles). Put secrets (passwords, API keys)
  in constants with an EMPTY default and document them in docs/HANDOFF.md for the operator.
  Never put a real password in the model or in git.
- Commit: `feat(marketplace): <item> <version>`.

## 5. Use it

- Widgets: `./mxcli.exe widget describe <name> -p <app>.mpr` gives the exact MDL for the
  widget (skill `custom-widgets`). Place it through bin/exec.sh, then check and look at the page.
- Modules: call their public microflows/Java actions; do not edit the module itself (updates
  would overwrite your edits). Wrap it in a project microflow instead.
- Record in docs/marketplace.md: installed, configured, how verified.

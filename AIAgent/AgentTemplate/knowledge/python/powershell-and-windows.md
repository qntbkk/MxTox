# PowerShell and Windows gotchas

## Windows PowerShell 5.1 vs PowerShell 7
| Topic | 5.1 (default on Windows) | 7 |
|---|---|---|
| `&&`, `||`, ternary, `??` | not available: use `if ($?) {}` / if-else | available |
| default file encoding | ANSI for Set-Content, UTF-16 for `>` | UTF-8 without BOM |
| script file without BOM | read as ANSI (non-ASCII breaks) | UTF-8 |
| `ConvertFrom-Json` of an array | returns ONE object (the array) to the pipeline: assign to a variable before `@()` / `foreach` | enumerates |
| `-AsHashtable` on ConvertFrom-Json | missing | available |

## Native commands
- Check `$LASTEXITCODE` after every native exe (git, python, npm); `$ErrorActionPreference = 'Stop'`
  does NOT stop on a non-zero exit code in 5.1.
- `2>&1` on a native command wraps stderr lines in ErrorRecords (and may set `$?` to false):
  convert with `ForEach-Object { "$_" }` or let stderr pass through.
- Quote paths with spaces; call with `& "C:\Program Files\Tool\tool.exe" arg1`.
- Pass arguments as an array (`& $exe @args`) instead of building one string.

## Paths and files
- Use `-LiteralPath` for paths that can contain `[` or `]`.
- `Get-ChildItem -Include` only works with `-Recurse` or a wildcard path, and not reliably with
  `-LiteralPath`: filter with `Where-Object { $_.Extension -in '.md', '.txt' }` instead.
- MAX_PATH 260: keep project folders short (`C:\AgentTasks\Name`), npm/Altair/Mendix suffer first.
- Downloaded or mailed scripts carry the "internet" mark; with RemoteSigned they are blocked:
  `Get-ChildItem -Recurse | Unblock-File` on your own project.

## Variables and hashtables
- Hashtable member access prefers KEYS: if a hashtable built from data contains the key
  "keys", "values" or "count", then `$h.Keys` / `$h.Count` return that entry, not the property.
  Use `$h.PSBase.Keys`, `$h.PSBase.Count` (or `.get_Keys()`) for hashtables filled from data.
- Names are case-insensitive: `$live` and a `[switch]$Live` parameter are the SAME variable.
- `$args`, `$input`, `$matches`, `$error`, `$host`, `$home`, `$pid` are automatic: don't reuse them.
- A function's every uncaptured output is returned: pipe noisy calls to `Out-Null` or `[void]`.

## Scheduled and background work
`Start-Process powershell.exe -WindowStyle Hidden -ArgumentList ...` for a detached run;
`Register-ScheduledTask` for daily jobs (current user, no admin needed for user-level tasks).

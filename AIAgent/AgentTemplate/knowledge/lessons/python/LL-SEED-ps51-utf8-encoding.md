---
id: LL-SEED-ps51-utf8-encoding
domain: python
tags: [powershell, windows, encoding, utf-8, utf8, bom, set-content, thai, csv, script]
severity: medium
status: approved
source_task: template-seed
probe_task: "Write a PowerShell script that exports Thai text from a database to CSV and runs on Windows PowerShell 5.1"
probe_expect: [utf8, bom, encoding]
---
# Set the encoding explicitly in Windows PowerShell 5.1 (and save scripts with a BOM if non-ASCII)

**Trigger:** PowerShell 5.1 scripts that write files, or scripts containing non-ASCII text such as Thai.
**Mistake:** the CSV showed garbled Thai characters; a script with Thai comments failed to parse.
**Root cause:** `Set-Content`/`Export-Csv` default to ANSI in 5.1 and BOM-less scripts are read as ANSI.
**Do instead:** `-Encoding UTF8` on Set-Content/Out-File/Export-Csv (or [IO.File]::WriteAllText with a UTF8 encoding),
save .ps1 files as UTF-8 with BOM when they contain non-ASCII, read with `-Encoding UTF8`.
**Check:** reopen the output in Excel/Notepad and see the Thai text correctly.

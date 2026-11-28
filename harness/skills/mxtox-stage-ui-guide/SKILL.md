---
name: mxtox-stage-ui-guide
description: Use in the UI review (U) and guide (G) stages: screenshots manifest, USER-GUIDE.md, FINAL-TEST.md, release notes.
---
# Stages U and G gates
U: the newest screens/run-N has manifest.json (valid JSON) and screenshots.
G: USER-GUIDE.md (at least 500 characters), release/FINAL-TEST.md (the guide followed step by step, PASS, no FAIL step), release/RELEASE-NOTES.md, lint clean, and the review still fresh (guides must not change workspace files after the review; if they must, review again).
Check: `{{MXTOX}} gate U|G --root . --type {{TYPE}}`.

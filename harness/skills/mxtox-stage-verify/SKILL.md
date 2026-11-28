---
name: mxtox-stage-verify
description: Use in the verify and deliver stage (V): full trace, independent review, defects, DELIVERY.md, START.ps1.
---
# Stage V gate
Needs: {{TRACE}} at level full, lint clean, DELIVERY.md (what, how to run, how verified with real numbers, limits), START.ps1, no open blocker/high defect, and a FRESH review.
1. Run the real tests; put real output in DELIVERY.md.
2. Run the mxtox-delivery-reviewer subagent LAST. Its review is only valid while the trace table and workspace files are unchanged: after any edit, review again.
3. Check: `{{MXTOX}} gate V --root . --type {{TYPE}}`.

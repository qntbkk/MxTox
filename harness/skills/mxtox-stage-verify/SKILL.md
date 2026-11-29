---
name: mxtox-stage-verify
description: Use in the verify and deliver stage (V): full trace, independent review, defects, DELIVERY.md, START.ps1.
---
# Stage V gate
Needs: {{TRACE}} at level full, lint clean, DELIVERY.md (what, how to run, how verified with real numbers, limits), START.ps1, no open blocker/high defect, and a FRESH review.
1. Run the real tests; put real output in DELIVERY.md.
2. Run the mxtox-delivery-reviewer subagent LAST. Its review is only valid while the trace table and workspace files are unchanged: after any edit, review again.
3. Check: `{{MXTOX}} gate V --root . --type {{TYPE}}`.

## Cross-review (v0.5.0)
The gate needs one fresh PASS stamp per role of `review-policy.json` (see `{{MXTOX}} review-policy`), from at least 2 different models. Run the reviewers in this order, each as its own subagent, each without reading the others' notes first: `mxtox-delivery-reviewer` (correctness), `mxtox-adversarial-reviewer`, `mxtox-security-reviewer`, and for ml/dl/data/webapp tasks the domain reviewer (`mxtox-ml-reviewer`, `mxtox-data-reviewer`, `mxtox-ui-reviewer`). Any edit after a stamp makes ALL stamps stale: fix first, then review again. A FAIL stamp is fixed by changing the work, never by editing REVIEW files.

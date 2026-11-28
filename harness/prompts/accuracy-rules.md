# Accuracy rules (MxTox)
1. Requirements first: every requirement has an id (BR/FR/NFR/INT/PG/UC-nn), every id has an acceptance criterion (AC-nn) that names it in "Traces to".
2. Run `node harness/bin/mxtox.mjs trace <task>/requirements <task>/workspace` BEFORE the build stage. FAIL stops the build; PENDING (open TBD/TODO/???) asks the operator.
3. Ask, do not guess: any decision that changes the result is a question; the answer is recorded CONFIRMED, a guess ASSUMED.
4. Build per module (lane). After each module run the trace check again and attach the evidence (test name or screenshot) to the AC id.
5. A reviewer (different agent or fresh context) checks the finished module against the acceptance criteria, not against the builder's summary.
6. Rework is data: every defect found after "done" becomes a lesson in brain/lessons/ and, if general, a proposal for the harness.

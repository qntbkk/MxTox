# Defect / feedback round {{ROUND}}  (stage {{STAGE}}, task {{TASK_NAME}})

{{INTERACTION}}
{{WEB}}

The operator tested your delivery and reported problems. The reports (copies) are in
`{{ROUND_DIR}}/` (text files plus any screenshots or logs: read them all). Use the skill
`.claude/skills/defect-fixing/SKILL.md`.

Follow the read order in CLAUDE.md (memory first: you are continuing earlier work), then
for EACH report:

1. Reproduce it. Record the exact command and the observed error. If you cannot reproduce
   it, say what you tried and what information you need.
2. Find the ROOT cause (not the symptom). Ask: why did I make this mistake the first time,
   and what rule would have prevented it?
3. Fix it in `workspace/`, add or extend an automated check that fails before the fix and
   passes after it, and re-run all existing checks.
4. Write ONE lesson per root cause (not per symptom) as `memory/lessons/LL-{{TODAY}}-<short-slug>.md`
   when the mistake could happen again in ANOTHER task. Skip lessons for one-off typos or
   task-specific data facts (those go to `memory/TASK-MEMORY.md`). Before writing, read
   `knowledge/lessons/` and `memory/lessons/`: if a lesson already covers it, do not duplicate;
   mention its id instead. Use exactly this format:

```markdown
---
id: LL-{{TODAY}}-<short-slug>
domain: altair | ml | dl | webapp | python | data | general
tags: [5-10 lowercase keywords someone would use when describing a similar task]
severity: high | medium | low
status: candidate
source_round: {{STAGE}}
source_task: {{TASK_NAME}}
probe_task: "<one sentence describing a NEW task where this mistake could happen again>"
probe_expect: [<2-4 keywords that a correct answer to the probe must contain>]
---
# <Rule in one line, imperative>

**Trigger:** when this applies (the situation, not this task's data).
**Mistake:** what went wrong and the symptom/error message the operator saw.
**Root cause:** why it happened.
**Do instead:** the correct practice, concrete (operator names, parameters, code pattern).
**Check:** how to verify it is right before delivering.
```

   `probe_task` and `probe_expect` become a benchmark case for the template, so make the
   probe general (another dataset, another app) and the keywords specific to the fix.
   Every `probe_expect` word must appear LITERALLY in the lesson text (title or body), and the
   tags must contain the words someone would use to describe the probe task; otherwise the
   template rejects the lesson.
5. Update `DELIVERY.md` (what changed, new verification evidence), `memory/TASK-MEMORY.md`
   (history line, structure changes) and `memory/RESUME.md`.

Write `{{RESULT_FILE}}` with `items` (one entry per report file: id = file name without
extension, status fixed | needs_info | not_reproducible), `lessons` (ids written), and status
`ready` (or `needs_input` with questions for reports you could not handle).
The operator reviews the round; approved lessons are taught to the template so the next
task does not repeat the mistake.

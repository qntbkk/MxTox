---
name: mxtox-stage-interview
description: Use in the interview stage of a task that has a MyMxTox folder: read the digest and the question set, write MyMxTox/interview.json, run interview-finish and repair what it reports.
---
# The interview (stage I)
The task folder holds `MyMxTox/`. Your job is one file: `MyMxTox/interview.json`. Code does the rest (interview.md, the blueprint, the trace rows, the checks).
The stage prompt names the task folder (`--root`).

## Read only these
- `MyMxTox/question-set.json`: the sections and fields for this task type and size, the rules, and the shape of interview.json.
- `MyMxTox/digest.md`: the goal in the operator's words, the operator's answers so far, and the first lines of every input file with its path.
- An input file in full only when the digest says "read directly" or you need more of it. No web research, no sub-agents, no code.
- For a task of type auto: decide the domain first (webapp, altair, ml, dl, data, python or general), write it as `domain`, and run `{{MXTOX}} interview-prepare --root <task folder> --type <that domain>` once, then read question-set.json again.

## Write only `MyMxTox/interview.json`
Never write interview.md, blueprint.*, answers.json, manifest.json, inputs.index.json or the trace table: code renders them from your interview.json and overwrites any edit.

- One entry in `sections` for every section of the set. Status `decided`, `open`, `not_discussed` or `not_applicable` (only for an optional section, with a reason).
- One `items` entry per field value. A table field takes one item per row.
- **Every decided item cites its source.** `{"type":"file","ref":"<path as in the digest>","quote":"<exact words from that file>"}` or `{"type":"operator","ref":"<answer id>","quote":"<words from that answer>"}`. Code checks that the quote really occurs in the file or the answer. An invented quote fails the stage.
- **A fact you cannot source goes to the operator**: add a `questions_for_operator` entry in plain business words (no technology, no platform names, no suggested number), keep the section `open`.
- **A choice you must make** (how it should work) becomes an `assumptions` row (what is open, what the build will use, who confirms) and an item with source `{"type":"assumed","ref":"A1"}`. It counts only after the operator says yes. You cannot accept it yourself.
- Two sources that disagree: a `contradictions` entry that quotes both and asks which is true.
- Never invent people, screens, numbers, rules. Never write "standard approval flow", TBD, TODO, "...", or a name in angle brackets.
- Keep version 1 inside the size. What does not fit goes to Later (section SL) with the reason.
- `requirements`: one `BP-nn` per testable behaviour, with an acceptance sentence that names a number or something you can see. They become the first rows of the requirement trace, and every later stage must keep them.
- Do not decide the technology or the model structure. That is the next stage.

## Then
1. `{{MXTOX}} interview-finish --root <task folder>`: it validates interview.json, renders the files and prints the status and the findings.
2. Repair every `error` (IV002 shape, IV003 a required section or field, IV004 a quote that does not occur, IV005 a placeholder, IV007 an incomplete assumption, IV010 too big for the size, IV011 a requirement without a testable acceptance, IV013 an operator answer that is not used yet) and run it again. `pending` findings (IV006, IV008) are the operator's: they go out as questions, do not answer them yourself.
3. When the operator has answered, the digest lists the answers with ids (ANS-001 ...). Put each answer into the interview as an item whose source is `{"type":"operator","ref":"ANS-001","quote":"words from the answer"}`, and replace the assumption it overrides.
4. In a headless run nobody can answer: use assumptions (not questions) for everything you cannot source, and say so in your summary. Approval then records them as accepted by the run.
5. Check like the gate does: `{{MXTOX}} interview-status --root <task folder> --json`.
6. Write the stage result file as the stage prompt says (status ready when `ready` is true, needs_input while the operator has to answer).

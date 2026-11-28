# Team orchestration (MxTox)
- Lead agent: reads the requirements, runs `mxtox limits` and `mxtox lanes <limit> <Modules...>`, writes lanes to the plan.
- Lane agents: build ONLY the modules of their lane in their own copy of the model; the shared domain model is built first by lane 1, then the other lanes start in parallel.
- Reviewer lane: starts when a lane reports done; read-only.
- Merge: the lead integrates lanes one by one, runs the full check after each merge.
- Max parallel agents: Settings > Harness (auto = from CPU/RAM of this PC, or a number).

## Mendix apps

In a Mendix app the interview is stage P (Kickoff), not a stage I: the stage prompt says so, and everything above applies to it.
The task folder (`--root`) is the folder above `mxapps/`, not the Mendix project inside it.
Code seeds the BP rows into `MyMxTox/trace-seed.md` and into `docs/progress/TRACE.md` of every project under `mxapps/` that has one; stage 2 copies `trace-seed.md` when the project does not exist yet. Every later stage keeps all BP rows there.

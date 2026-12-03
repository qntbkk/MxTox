# MXTOX001: database work inside a loop (N+1).
#
# A database retrieve or a commit inside a loop runs once per iteration. So does a
# sub-microflow called inside the loop that retrieves or commits (followed up to
# three calls deep). mxcli's CONV011 covers a commit directly in the loop; this
# rule adds database retrieves and work hidden in called sub-microflows, the
# pattern that made DelayWarningPilot's dashboard tile microflow query twice per
# activity.
#
# Fix: retrieve the list once before the loop (one XPath over all rows) and look
# items up in memory (Find / Filter list operations), or aggregate with OQL or an
# XPath count; collect changed objects in a list and commit the list once after
# the loop.
#
# MxTox copies it into <project>/.claude/lint-rules/ only while its own lint runs (never left there: the toolkit lint
# ratchet would count it as a rise). The MxTox build gate
# fails on it. Option (lint-config.yaml, rules: MXTOX001: options:):
#   exempt_name_parts: flows whose name contains one of these are skipped
#                      (default: Seed, for one-off demo data loaders)

RULE_ID = "MXTOX001"
RULE_NAME = "DatabaseWorkInLoop"
DESCRIPTION = "No database retrieve or commit inside a loop, directly or through a called sub-microflow"
CATEGORY = "performance"
SEVERITY = "warning"
REQUIRES = ["full"]

MAX_DEPTH = 3

def _direct_db(qn):
    # (kind, entity) of the first database retrieve or commit anywhere in the flow, or None
    for a in activities_for(qn, nested = True):
        if a.action_type == "RetrieveAction" and a.retrieve_source == "database":
            return ("retrieves " + a.entity_ref, qn)
        if a.action_type == "CommitObjectsAction" or (a.action_type in ("CreateObjectAction", "ChangeObjectAction") and a.commit_type in ("Yes", "YesWithoutEvents")):
            return ("commits", qn)
    return None

def _calls(qn):
    out = []
    for a in activities_for(qn, nested = True):
        if a.action_type == "MicroflowCallAction" and a.action_ref and not a.queue_ref:
            out.append(a.action_ref)
    return out

def _db_via(start):
    # Starlark has no recursion: walk the call graph breadth-first to MAX_DEPTH.
    seen = {}
    frontier = [start]
    for depth in range(MAX_DEPTH):
        nxt = []
        for qn in frontier:
            if qn in seen:
                continue
            seen[qn] = True
            hit = _direct_db(qn)
            if hit != None:
                return hit
            nxt.extend(_calls(qn))
        frontier = nxt
    return None

def check():
    user = {}
    for d in documents():
        user[d.module_name] = True
    names = {}
    for m in microflows():
        names[m.qualified_name] = True
    exempt = get_list_option("exempt_name_parts", ["Seed"])
    out = []
    reported = {}
    for m in microflows():
        if m.module_name not in user:
            continue
        skip = False
        for part in exempt:
            if part and part in m.name:
                skip = True
        if skip:
            continue
        for a in activities_for(m.qualified_name, nested = True):
            if a.loop_depth < 1:
                continue
            what = None
            if a.action_type == "RetrieveAction" and a.retrieve_source == "database":
                what = "retrieves %s from the database" % a.entity_ref
            elif a.action_type == "MicroflowCallAction" and a.action_ref in names and not a.queue_ref:
                hit = _db_via(a.action_ref)
                if hit != None:
                    what = "calls %s, which %s (in %s)" % (a.action_ref, hit[0], hit[1])
            if what == None or (m.qualified_name + what) in reported:
                continue
            reported[m.qualified_name + what] = True
            out.append(violation(
                message = "%s %s inside a loop: one database round trip per iteration (N+1)." % (m.qualified_name, what),
                location = location(module = m.module_name, document_type = "microflow", document_name = m.name),
                suggestion = "Retrieve once before the loop and use Find/Filter on the list, aggregate with XPath/OQL, or commit a list once after the loop.",
            ))
    return out

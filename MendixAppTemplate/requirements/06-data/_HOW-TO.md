# Data: what to put here (this help file is not imported)

- Initial or sample data as CSV, JSON or XLSX, one file per entity: `categories.csv`, `machines.json`.
- The first row of a CSV is the header and should use the attribute names from the FDS.
- Files are summarized for the agent (size, row count, first line), never pasted into the prompt,
  so large files cost no extra tokens. The agent builds an import (Admin upload page or startup seed).
- No real personal data. Anonymize first.
- Write the load rule in `03-technical-requirements/TRS.md` section 3.

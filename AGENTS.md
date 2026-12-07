# ALL Rack — agent notes

- **Operator console:** build with `bash console-build/deploy-client.sh`, run with `bash start-console.sh` (http://localhost:8130). UI lives in `console-export/dist`; SQLite in `console-export/data/console.db`.
- **Do not** treat `backend/static/` as the console UI.
- **Do not** swap v3.3/v4 pipeline scripts into live `analyze_slots_2dbox.py` without explicit approval.
- **Do not** invent pipeline benchmark results; report only verified runs.
- **B3 +1 REVOKED** — do not reintroduce that scoring rule.
- **No sample/demo KPIs** in History or Dashboard; use ledger data only.
- Nav: Dashboard, History, Events, Add Member, Settings, ROI, LED, Evaluation (no Integrations page).
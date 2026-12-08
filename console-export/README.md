# ALL Rack Operator Console

This folder contains the bundled operator console. The source checkout launcher
starts the local Python inference service and serves the console on port 8000:

```bash
bash ../start-console.sh
```

The standalone launchers (`start-console.sh` / `start-console.bat`) use port 8130
when no source checkout is available. A local PostgreSQL database with the
migrated `operator_console` schema is required. Put the connection in a private
`.env` file beside the launcher:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5433/allrack
```

For the source launcher, configure `../console-build/.env` instead. Follow the
[migration instructions](../README.md#console-database-postgresql) before starting.
The console stops if PostgreSQL is unavailable; it does not open SQLite.

Settings, members, events, evaluation runs, daily logs and live batch IDs live in
PostgreSQL. `data/console.db` is retained as the original migration source, and
`data/console.db-backup-*` are consistent snapshots. New edits go to PostgreSQL.
Back up `data/clips/` and `data/member-photos/` separately with the database dump.

Settings supplies the saved grace, hold, confidence and count capacity to
Evaluation. The LED misses switch also persists. Unsupported scheduled exports,
notifications and retention controls are labelled unavailable. +1/−1 scoring
and uncertain-attribution rules remain fixed.

Sign in using the configured operator credentials. When no operator password is
configured, only trusted local sign-ins are supported. Restarting clears login
sessions, so an open browser may need to sign in again.

Rebuild from the source checkout using `bash console-build/deploy-client.sh`.
Do not edit the generated `server.js` or `dist/` bundle directly.

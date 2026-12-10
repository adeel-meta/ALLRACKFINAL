# AllRack workspace storage

Keep the daily development checkout on the main drive. It contains the console
and backend source, their current builds and dependencies, the runtime models,
the CAM 04 calibration, and the verification code and reports. Keep
`test-clips/test.webm` in the checkout and use the existing `test2.webm` in
`~/Videos/Screencasts/`. PostgreSQL and `console-export/data/` hold operator
data, evidence clips, portraits, and the SQLite migration backup.

Use the second drive for old analysis runs, training data and checkpoints,
release archives, and retired browser assets. Write new long-running experiments
there by passing a new `--out-dir` to `scripts/run_allrack.py`. Write deployment
archives directly to a destination on that drive by passing its full path to
`deploy/cpanel/package-for-upload.sh`.

The cleanup archive contains `verified.json` with the original paths relative
to `~/Desktop/rack`, each archive checksum, and individual file checksums. The
original ZIP and cPanel tarball are stored under their original names. The
other files are grouped into tar archives that preserve Linux file modes and
links. Use `tar -tf` to locate a path and restore it into a staging directory
first. For example, to recover an older test clip, run from a fresh directory:

```sh
tar -xf "$ALLRACK_ARCHIVE/secondary-test-media.tar" -- all-rack/test-clips/seg-27p25-35m.mkv
```

Set `ALLRACK_ARCHIVE` to the archive directory on the mounted second drive.
Compare the restored file with its SHA-256 in `verified.json`, then copy it
back to its original relative path if needed. Keep the local `outputs` directory
available for `eval-jobs`, `scoring-events`, `cam04-integration-v1`, and the
Ultralytics configuration.

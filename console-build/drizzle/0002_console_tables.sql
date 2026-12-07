DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE settings (
  id INTEGER PRIMARY KEY,
  grace_seconds INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  rack_full INTEGER NOT NULL,
  confidence REAL NOT NULL,
  pts_plus INTEGER NOT NULL,
  pts_minus INTEGER NOT NULL,
  borrow_window_seconds INTEGER NOT NULL,
  digest_time TEXT NOT NULL,
  digest_email TEXT NOT NULL,
  scoring_mode TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  color TEXT NOT NULL,
  pts INTEGER NOT NULL DEFAULT 0,
  returns INTEGER NOT NULL DEFAULT 0,
  missed INTEGER NOT NULL DEFAULT 0,
  recoveries INTEGER NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 0,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  member_since TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT 'Dumbbell Rack Area',
  face_enrolled INTEGER NOT NULL DEFAULT 1,
  track_across INTEGER NOT NULL DEFAULT 1,
  scoring_enabled INTEGER NOT NULL DEFAULT 1,
  show_on_led INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  time_label TEXT NOT NULL,
  member_name TEXT NOT NULL,
  zone TEXT NOT NULL,
  equip TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  pts INTEGER NOT NULL,
  conf REAL NOT NULL,
  dur TEXT NOT NULL,
  img TEXT NOT NULL DEFAULT 'rack-closeup',
  source TEXT NOT NULL DEFAULT 'pipeline',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE daily_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_label TEXT NOT NULL,
  events INTEGER NOT NULL,
  plus INTEGER NOT NULL,
  minus INTEGER NOT NULL,
  rate REAL NOT NULL,
  status TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE eval_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_name TEXT NOT NULL,
  video_name TEXT NOT NULL DEFAULT '',
  rack_full INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  grace_seconds INTEGER NOT NULL,
  sample_count INTEGER NOT NULL,
  duration_sec REAL NOT NULL,
  raw_transitions INTEGER NOT NULL,
  held_transitions INTEGER NOT NULL,
  suppressed INTEGER NOT NULL,
  clamped INTEGER NOT NULL,
  scored_plus INTEGER NOT NULL,
  scored_minus INTEGER NOT NULL,
  inconclusive INTEGER NOT NULL,
  pending INTEGER NOT NULL,
  net_points INTEGER NOT NULL,
  events_json TEXT NOT NULL,
  pushed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

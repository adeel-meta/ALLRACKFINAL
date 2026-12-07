// Drizzle schema for the ALL Rack Operator Console.
// All console state lives here so every screen reads and writes the same
// records: settings drive both the live-pipeline view and Evaluation runs,
// Evaluation runs can push scored events into the shared events ledger, and
// event/member changes show up on the Dashboard and LED leaderboard.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  graceSeconds: integer("grace_seconds").notNull(),
  holdSeconds: integer("hold_seconds").notNull(),
  rackFull: integer("rack_full").notNull(),
  confidence: real("confidence").notNull(),
  ptsPlus: integer("pts_plus").notNull(),
  ptsMinus: integer("pts_minus").notNull(),
  borrowWindowSeconds: integer("borrow_window_seconds").notNull(),
  digestTime: text("digest_time").notNull(),
  digestEmail: text("digest_email").notNull(),
  scoringMode: text("scoring_mode").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const members = sqliteTable("members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  tier: text("tier").notNull(),
  color: text("color").notNull(),
  pts: integer("pts").notNull().default(0),
  returns: integer("returns").notNull().default(0),
  missed: integer("missed").notNull().default(0),
  recoveries: integer("recoveries").notNull().default(0),
  rate: real("rate").notNull().default(0),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  memberSince: text("member_since").notNull().default(""),
  zone: text("zone").notNull().default("Dumbbell Rack Area"),
  faceEnrolled: integer("face_enrolled", { mode: "boolean" })
    .notNull()
    .default(true),
  trackAcross: integer("track_across", { mode: "boolean" })
    .notNull()
    .default(true),
  scoringEnabled: integer("scoring_enabled", { mode: "boolean" })
    .notNull()
    .default(true),
  showOnLed: integer("show_on_led", { mode: "boolean" })
    .notNull()
    .default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const events = sqliteTable("events", {
  id: text("id").primaryKey(),
  timeLabel: text("time_label").notNull(),
  verifiedMemberId: integer("verified_member_id"),
  memberName: text("member_name").notNull(),
  zone: text("zone").notNull(),
  equip: text("equip").notNull(),
  type: text("type", { enum: ["take", "return", "missing", "restored"] }).notNull(),
  status: text("status", {
    enum: ["pending", "confirmed", "escalated"],
  }).notNull(),
  pts: integer("pts").notNull(),
  conf: real("conf").notNull(),
  dur: text("dur").notNull(),
  img: text("img").notNull().default("rack-closeup"),
  clip: text("clip").notNull().default(""),
  clipStart: real("clip_start"),
  clipEnd: real("clip_end"),
  source: text("source").notNull().default("pipeline"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const liveEventBatches = sqliteTable("live_event_batches", {
  requestId: text("request_id").primaryKey(),
  payload: text("payload").notNull(),
  idsJson: text("ids_json").notNull(),
});

export const dailyLogs = sqliteTable("daily_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  dateLabel: text("date_label").notNull(),
  events: integer("events").notNull(),
  plus: integer("plus").notNull(),
  minus: integer("minus").notNull(),
  rate: real("rate").notNull(),
  status: text("status").notNull(),
});

export const evalRuns = sqliteTable("eval_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** Client idempotency key so a finished inference is not logged twice on retry. */
  runKey: text("run_key").unique(),
  sourceName: text("source_name").notNull(),
  videoName: text("video_name").notNull().default(""),
  rackFull: integer("rack_full").notNull(),
  holdSeconds: integer("hold_seconds").notNull(),
  graceSeconds: integer("grace_seconds").notNull(),
  sampleCount: integer("sample_count").notNull(),
  durationSec: real("duration_sec").notNull(),
  rawTransitions: integer("raw_transitions").notNull(),
  heldTransitions: integer("held_transitions").notNull(),
  suppressed: integer("suppressed").notNull(),
  clamped: integer("clamped").notNull(),
  scoredPlus: integer("scored_plus").notNull(),
  scoredMinus: integer("scored_minus").notNull(),
  inconclusive: integer("inconclusive").notNull(),
  pending: integer("pending").notNull(),
  netPoints: integer("net_points").notNull(),
  eventsJson: text("events_json").notNull(),
  pushed: integer("pushed", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

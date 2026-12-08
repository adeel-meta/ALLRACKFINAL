import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { findMemberPortrait, memberPortraitUpdates, type PortraitMember } from "../src/memberPortraits";

let root: string;
const front = `front-${"f".repeat(36)}.jpg`;
const newerFront = `front-${"0".repeat(36)}.jpg`;
const right = `right-${"a".repeat(36)}.jpg`;
const member: PortraitMember = { id: 21, photoFront: front, photoRight: right, photoLeft: "", faceEnrolled: true };
beforeEach(() => { root = mkdtempSync(resolve(tmpdir(), "allrack-portrait-test-")); mkdirSync(resolve(root, "21")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function file(name: string, modified: number) {
  const path = resolve(root, "21", name);
  writeFileSync(path, "disk lookup fixture");
  utimesSync(path, modified, modified);
}

test("missing member directory clears stale filenames and legacy enrollment", () => {
  expect(memberPortraitUpdates(root, { ...member, id: 11 })).toEqual({ photoFront: "", photoRight: "", faceEnrolled: false });
});

test("partial portraits keep available files while clearing only missing references", () => {
  file(right, 100);
  expect(memberPortraitUpdates(root, member)).toEqual({ photoFront: "" });
  expect(findMemberPortrait(root, member, "right")).toBe(right);
  expect(findMemberPortrait(root, member, "front")).toBeNull();
});

test("recovery uses modification time, ignores invalid names/directories and fixes enrollment", () => {
  file(front, 100);
  file(newerFront, 200);
  file("front-zzzz.jpg", 300);
  mkdirSync(resolve(root, "21", `front-${"e".repeat(36)}.jpg`));
  expect(memberPortraitUpdates(root, { ...member, photoFront: "", photoRight: "", faceEnrolled: false }))
    .toEqual({ photoFront: newerFront, faceEnrolled: true });
});

test("a valid existing reference is preserved even when other files are newer", () => {
  file(front, 100);
  file(newerFront, 200);
  file(right, 300);
  expect(memberPortraitUpdates(root, member)).toEqual({});
});

test("a different pose or path cannot be served as the requested portrait", () => {
  file(right, 100);
  expect(findMemberPortrait(root, { ...member, photoFront: right }, "front")).toBeNull();
  expect(findMemberPortrait(root, { ...member, photoFront: "../private.jpg" }, "front")).toBeNull();
});

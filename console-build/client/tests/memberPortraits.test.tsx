import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar, memberHasPortraits, memberPhotoUrl } from "../src/shared";

const empty = { id: 11, faceEnrolled: true, photoFront: "", photoRight: "", photoLeft: "" };

test("legacy enrolled members without files show initials without requesting an image", () => {
  expect(memberHasPortraits(empty)).toBe(false);
  const url = memberPhotoUrl(empty);
  expect(url).toBeUndefined();
  const html = renderToStaticMarkup(<Avatar name="Ali Khan" color="#123456" src={url} />);
  expect(html).toContain("AK");
  expect(html).not.toContain("<img");
});

test("an available portrait is used even if the old enrollment flag was false", () => {
  const member = { ...empty, id: 21, faceEnrolled: false, photoFront: "front-existing.jpg" };
  const url = memberPhotoUrl(member);
  expect(memberHasPortraits(member)).toBe(true);
  expect(url).toBe("/member-photos/21/front?v=front-existing.jpg");
  const html = renderToStaticMarkup(<Avatar name="Ali Khan" color="#123456" src={url} />);
  expect(html).toContain("<img");
  expect(html).toContain("front-existing.jpg");
});

test("partial enrollment uses a saved pose for the avatar but not for a missing explicit pose", () => {
  const member = { ...empty, photoRight: "right-existing.jpg" };
  expect(memberPhotoUrl(member)).toBe("/member-photos/11/right?v=right-existing.jpg");
  expect(memberPhotoUrl(member, "front")).toBeUndefined();
  expect(memberPhotoUrl(member, "left")).toBeUndefined();
  expect(memberPhotoUrl(null)).toBeUndefined();
});

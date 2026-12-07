import { describe, expect, it } from "vitest";
import {
  CAMPUS_KEYBOARD_STEP,
  CAMPUS_PAN_LIMIT,
  campusYawForDepartment,
  clampCampusPan,
  panCampusByDrag,
  panCampusByKey,
} from "./campus-math";

describe("campus panorama controls", () => {
  it("keeps the full journey within exactly 180 degrees", () => {
    expect(clampCampusPan(99)).toBe(Math.PI / 2);
    expect(clampCampusPan(-99)).toBe(-Math.PI / 2);
    expect(CAMPUS_PAN_LIMIT * 2).toBe(Math.PI);
  });

  it("uses the same left and right direction for drag and keyboard input", () => {
    expect(panCampusByDrag(0, 100)).toBeGreaterThan(0);
    expect(panCampusByKey(0, "ArrowLeft")).toBe(CAMPUS_KEYBOARD_STEP);
    expect(panCampusByDrag(0, -100)).toBeLessThan(0);
    expect(panCampusByKey(0, "ArrowRight")).toBe(-CAMPUS_KEYBOARD_STEP);
  });

  it("turns toward the selected department", () => {
    expect(campusYawForDepartment(60)).toBeCloseTo(-Math.PI / 3);
    expect(campusYawForDepartment(-60)).toBeCloseTo(Math.PI / 3);
    expect(campusYawForDepartment(0)).toBe(0);
  });
});

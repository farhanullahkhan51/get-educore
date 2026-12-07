export const CAMPUS_PAN_LIMIT = Math.PI / 2;
export const CAMPUS_KEYBOARD_STEP = Math.PI / 12;

export function clampCampusPan(value: number): number {
  return Math.max(-CAMPUS_PAN_LIMIT, Math.min(CAMPUS_PAN_LIMIT, value));
}

/** Dragging right reveals the left side of the panorama, like moving a photo. */
export function panCampusByDrag(current: number, deltaX: number): number {
  return clampCampusPan(current + deltaX * 0.0035);
}

export function panCampusByKey(current: number, key: string): number {
  if (key === "ArrowLeft") return clampCampusPan(current + CAMPUS_KEYBOARD_STEP);
  if (key === "ArrowRight") return clampCampusPan(current - CAMPUS_KEYBOARD_STEP);
  return current;
}

export function campusYawForDepartment(angleDegrees: number): number {
  if (angleDegrees === 0) return 0;
  return clampCampusPan((-angleDegrees * Math.PI) / 180);
}

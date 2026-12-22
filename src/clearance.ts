// Signed distance along the course axis is a conservative lower bound for
// every point on a gate plane, even during a jump or a switch to cockpit.
export const gateOpen = (plane: number, cameraZ: number) =>
  Math.min(1, Math.max(0, (plane + cameraZ - 6.75) / 4))

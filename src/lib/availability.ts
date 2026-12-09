export const availabilityLabels = {
  available: "Available",
  busy: "Busy",
  out: "Going outside",
  unavailable: "Unavailable",
  leave: "On leave",
} as const;

export type AvailabilityState = keyof typeof availabilityLabels;

export type RoommateAvailability = {
  member_id: string;
  display_name: string;
  state: AvailabilityState;
};

export function availabilityLabel(state: string) {
  return availabilityLabels[state as AvailabilityState] ?? state;
}

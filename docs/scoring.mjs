export function exposure({ ice, low, inches, winter, rural }) {
  return Math.min(
    100,
    Math.round(
      (ice ? 55 : 0) +
        Math.min(75, inches * 24) * (low > 34 ? 0.45 : low > 32 ? 0.8 : 1) +
        (winter ? 10 : 0) +
        (rural && (ice || inches > 0) ? 8 : 0),
    ),
  );
}
export function scenarios(score) {
  const severe = Math.round(100 * (score / 100) ** 2);
  const limited = Math.round(100 * (1 - score / 100) ** 2);
  return [
    "Limited impact",
    "Localized disruption",
    "Widespread disruption",
  ].map((name, i) => ({
    name,
    weight: [limited, 100 - limited - severe, severe][i],
    closure: [2, 35, 90][i],
  }));
}

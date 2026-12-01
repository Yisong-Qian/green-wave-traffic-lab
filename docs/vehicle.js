import { mod, progressionProbe } from "./chart.js";

export const EXIT_SECONDS = 2;

export function signalAt(phase, time, cycle) {
  return phase.segments.find(segment => mod(time - segment.start, cycle) < segment.duration).state;
}

export function redWaitDeparture(report, route) {
  let firstRed = null;
  for (let departure = 0; departure < report.cycle; departure++) {
    const events = progressionProbe(report, route, departure);
    for (const [index, event] of events.entries()) {
      const phase = report.intersections[event.node][route.axis];
      if (signalAt(phase, event.arrival, report.cycle) !== "red") continue;
      if (index > 0) return departure;
      firstRed ??= departure;
    }
  }
  return firstRed;
}

export function vehicleAt(probe, time) {
  const index = probe.findLastIndex(stop => stop.arrival <= time);
  if (index < 0) return null;

  const { pass } = probe[index];
  if (time < pass) return { kind: "waiting", index, progress: 0 };

  const next = probe[index + 1];
  if (!next) {
    const progress = Math.min(1, (time - pass) / EXIT_SECONDS);
    return { kind: progress < 1 ? "crossing" : "finished", index, progress };
  }

  const crossing = Math.min(1, (next.arrival - pass) / 2);
  const elapsed = time - pass;
  if (elapsed < crossing) return { kind: "crossing", index, progress: elapsed / crossing };
  return { kind: "travel", index, progress: (elapsed - crossing) / (next.arrival - pass - crossing) };
}

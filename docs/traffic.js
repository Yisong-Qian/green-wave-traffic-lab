import { progressionProbe } from "./chart.js";
import { EXIT_SECONDS, vehicleAt } from "./vehicle.js";

export const TRAFFIC_CYCLES = 5;
export const PASS_GAP = 2;

export function validateIntervals(intervals) {
  for (const axis of ["ew", "ns"]) {
    const interval = intervals[axis];
    if (!Number.isInteger(interval) || interval < 5 || interval > 120) {
      throw new RangeError("发车间隔须为 5–120 秒的整数。");
    }
  }

}

export function buildTraffic(report, demand, horizon, nextGreen) {
  for (const { intervals } of demand) validateIntervals(intervals);
  const count = { ew: 0, ns: 0 };
  for (const { axis } of report.routes) count[axis]++;
  const entrances = { ew: 0, ns: 0 };
  const flows = report.routes.map(route => {
    const axis = route.axis;
    const entry = entrances[axis]++;
    const regimes = demand.filter(({ intervals }, index) => !index || intervals[axis] !== demand[index - 1].intervals[axis]);
    const vehicles = [];
    let earliestPass = [];
    for (const [index, { at, intervals }] of regimes.entries()) {
      const interval = intervals[axis];
      const offset = Math.floor(entry * interval / count[axis]);
      const end = Math.min(horizon, regimes[index + 1]?.at ?? horizon);
      const first = Math.max(at + offset, (vehicles.at(-1)?.departure ?? -Infinity) + interval);
      for (let departure = first; departure < end; departure += interval) {
        const stops = progressionProbe(report, route, departure, earliestPass, nextGreen);
        vehicles.push({ departure, stops, exit: stops.at(-1).pass + EXIT_SECONDS });
        earliestPass = stops.map(stop => stop.pass + PASS_GAP);
      }
    }
    return { route, vehicles };
  });
  return { horizon, flows };
}

export function createTraffic(report, intervals) {
  const demand = [{ at: 0, intervals }];
  return { ...buildTraffic(report, demand, report.cycle * TRAFFIC_CYCLES), intervals: { ...intervals } };
}

export function trafficAt(traffic, time) {
  let waiting = 0;
  let exited = 0;
  let totalWait = 0;
  const flows = traffic.flows.map(({ route, vehicles }) => {
    const queues = route.nodes.map(() => 0);
    const moving = [];
    for (const vehicle of vehicles) {
      if (vehicle.departure > time) break;
      for (const stop of vehicle.stops) totalWait += Math.max(0, Math.min(time, stop.pass) - stop.arrival);
      if (vehicle.exit <= time) {
        exited++;
        continue;
      }
      const frame = vehicleAt(vehicle.stops, time);
      if (frame.kind === "waiting") {
        queues[frame.index]++;
        waiting++;
      } else {
        moving.push(frame);
      }
    }
    return { route, queues, moving };
  });
  return { flows, waiting, exited, totalWait };
}

import { progressionProbe } from "./chart.js";
import { EXIT_SECONDS, vehicleAt } from "./vehicle.js";

export const TRAFFIC_CYCLES = 5;
export const PASS_GAP = 2;

export function createTraffic(report, intervals) {
  for (const axis of ["ew", "ns"]) {
    const interval = intervals[axis];
    if (!Number.isInteger(interval) || interval < 5 || interval > 120) {
      throw new RangeError("发车间隔须为 5–120 秒的整数。");
    }
  }

  const horizon = report.cycle * TRAFFIC_CYCLES;
  const count = { ew: 0, ns: 0 };
  for (const { axis } of report.routes) count[axis]++;
  const entrances = { ew: 0, ns: 0 };
  const flows = report.routes.map(route => {
    const interval = intervals[route.axis];
    const offset = Math.floor(entrances[route.axis]++ * interval / count[route.axis]);
    const vehicles = [];
    let earliestPass = [];
    for (let departure = offset; departure < horizon; departure += interval) {
      const stops = progressionProbe(report, route, departure, earliestPass);
      vehicles.push({ departure, stops, exit: stops.at(-1).pass + EXIT_SECONDS });
      earliestPass = stops.map(stop => stop.pass + PASS_GAP);
    }
    return { route, vehicles };
  });
  return { intervals: { ...intervals }, horizon, flows };
}

export function trafficAt(traffic, time) {
  let waiting = 0;
  let exited = 0;
  const flows = traffic.flows.map(({ route, vehicles }) => {
    const queues = route.nodes.map(() => 0);
    const moving = [];
    for (const vehicle of vehicles) {
      if (vehicle.departure > time) break;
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
  return { flows, waiting, exited };
}

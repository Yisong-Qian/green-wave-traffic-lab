import { mod } from "./chart.js";
import { available, clearance, cumulative, greenBounds, NODES } from "./timing.js";
import { buildTraffic } from "./traffic.js";

export const MPC_BUDGET = 500;
export const initialSplits = plan => Object.fromEntries(NODES.map(node => [node, plan[node].ew_green]));

export function createSchedule(scenario, plan, cycles) {
  const { cycle } = scenario;
  const local = Object.fromEntries(NODES.map(node => {
    const limits = scenario.nodes[node];
    return [node, {
      offset: plan[node].offset, initial: plan[node].ew_green,
      budget: available(cycle, limits), clearance: clearance(limits.ew), limits,
    }];
  }));
  const cycleIndex = (node, time) => Math.floor((time - local[node].offset) / cycle);
  const window = (node, axis, index) => {
    const { offset, initial, budget, clearance } = local[node];
    const ew = cycles[Math.min(index, cycles.length - 1)]?.[node] ?? initial;
    const start = index * cycle + offset;
    return axis === "ew" ? [start, start + ew] : [start + ew + clearance, start + clearance + budget];
  };
  const nextGreen = (node, axis, ready) => {
    const index = cycleIndex(node, ready);
    const [start, end] = window(node, axis, index);
    return ready < end ? Math.max(start, ready) : window(node, axis, index + 1)[0];
  };
  const signal = (node, axis, time) => {
    const [start, end] = window(node, axis, cycleIndex(node, time));
    if (time < start || time >= end + local[node].limits[axis].yellow) return "red";
    return time < end ? "green" : "yellow";
  };
  const phase = (node, axis, time) => {
    const index = cycleIndex(node, time);
    const [start, end] = window(node, axis, index);
    const yellow = local[node].limits[axis].yellow;
    const red = window(node, axis, index + 1)[0] - end - yellow;
    return { start, green: end - start, yellow, red, segments: [
      { state: "green", start, duration: end - start },
      { state: "yellow", start: end, duration: yellow },
      { state: "red", start: end + yellow, duration: red },
    ] };
  };
  const greenWindows = (node, axis, from, to) => {
    const windows = [];
    const last = cycleIndex(node, to);
    for (let index = cycleIndex(node, from); index <= last; index++) {
      const interval = window(node, axis, index);
      if (interval[1] > from && interval[0] < to) windows.push(interval);
    }
    return windows;
  };
  return { cycleIndex, nextGreen, signal, phase, greenWindows };
}

function verifiedSplit(scenario, split) {
  return split && NODES.every(node => {
    const [low, high] = greenBounds(scenario.cycle, scenario.nodes[node], "ew");
    return Number.isInteger(split[node]) && split[node] >= low && split[node] <= high;
  });
}

export function evaluateMpc({ scenario, plan, report, cycles, demand }, split) {
  const start = cycles.length * scenario.cycle;
  const end = start + scenario.cycle * 2;
  const schedule = createSchedule(scenario, plan, [...cycles, split]);
  const { flows } = buildTraffic(report, demand, end + 1, schedule.nextGreen);
  let wait = 0;
  let queued = 0;
  for (const { vehicles } of flows) {
    for (const { stops } of vehicles) {
      for (const { arrival, pass } of stops) {
        wait += Math.max(0, Math.min(pass, end) - Math.max(arrival, start));
        if (arrival <= end && end < pass) queued++;
      }
    }
  }
  const previous = cycles.at(-1) ?? initialSplits(plan);
  const change = NODES.reduce((sum, node) => sum + Math.abs(split[node] - previous[node]), 0);
  return { wait, queued, change, cost: wait + queued * scenario.cycle / 4 + change };
}

export function searchMpc(input, budget = MPC_BUDGET) {
  const deadline = performance.now() + budget;
  const { scenario, plan, cycles } = input;
  const previous = cycles.at(-1) ?? initialSplits(plan);
  const split = { ...previous };
  const before = evaluateMpc(input, split);
  let best = before;
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const node of NODES) {
      const current = split[node];
      let chosen = current;
      const [low, high] = greenBounds(scenario.cycle, scenario.nodes[node], "ew");
      const choices = new Set([-8, -4, 4, 8].map(delta => Math.max(low, Math.min(high, current + delta))));
      choices.delete(current);
      for (const value of choices) {
        if (performance.now() >= deadline) return { status: "timeout" };
        split[node] = value;
        const score = evaluateMpc(input, split);
        if (score.cost < best.cost) {
          best = score;
          chosen = value;
        }
      }
      split[node] = chosen;
    }
  }
  if (performance.now() >= deadline) return { status: "timeout" };
  return { status: best.cost < before.cost ? "improved" : "unchanged", split };
}

export function reviewMpc(input, candidate) {
  const previous = input.cycles.at(-1) ?? initialSplits(input.plan);
  const before = evaluateMpc(input, previous);
  if (candidate?.status === "improved" && verifiedSplit(input.scenario, candidate.split)) {
    const after = evaluateMpc(input, candidate.split);
    if (after.cost < before.cost) {
      return { status: "improved", split: { ...candidate.split }, before, after,
        changed: NODES.filter(node => candidate.split[node] !== previous[node]) };
    }
  }
  const status = ["unchanged", "timeout"].includes(candidate?.status) ? candidate.status : "error";
  return { status, split: { ...previous }, before, after: before, changed: [] };
}

function routeBand(scenario, schedule, route, start, end) {
  let allowed = [[start, end]];
  const times = cumulative(scenario, route);
  for (const [index, [lo, hi]] of times.entries()) {
    const windows = schedule.greenWindows(route.nodes[index], route.axis, start + lo, end + hi);
    allowed = allowed.flatMap(([a, b]) => windows.map(([left, right]) =>
      [Math.max(a, left - lo), Math.min(b, right - hi)]).filter(([left, right]) => left < right));
    if (!allowed.length) return { window: null, arrivals: [], bottlenecks: [] };
  }
  const [a, b] = allowed.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]) || x[0] - y[0])[0];
  const arrivals = times.map(([lo, hi], index) => {
    const node = route.nodes[index];
    const earliest = a + lo;
    const latest = b + hi;
    const [greenStart, greenEnd] = schedule.greenWindows(node, route.axis, earliest, latest)
      .find(([left, right]) => left <= earliest && right >= latest);
    return { node, earliest, latest, limiting: greenStart === earliest || greenEnd === latest };
  });
  return { window: { start: a, end: b, width: b - a }, arrivals,
    bottlenecks: arrivals.filter(event => event.limiting).map(event => event.node) };
}

export function mpcReport(scenario, report, schedule, time, epoch) {
  const { cycle } = scenario;
  const intersections = Object.fromEntries(NODES.map(node => [node, {
    ew: schedule.phase(node, "ew", time), ns: schedule.phase(node, "ns", time),
  }]));
  const routes = report.routes.map(route => {
    const band = routeBand(scenario, schedule, route, epoch * cycle, (epoch + 1) * cycle);
    let accumulated = 0;
    let handDrawn = 0;
    const segments = route.segments.map(segment => {
      const from = intersections[segment.start][route.axis];
      const to = intersections[segment.end][route.axis];
      const offset = mod(to.start - from.start, cycle);
      const sketch = (segment.travel[0] + segment.travel[1]) / 2 + from.green;
      accumulated += offset;
      handDrawn += sketch;
      return { ...segment, offset, sketch, cumulative_offset: accumulated, cumulative_sketch: handDrawn };
    });
    return { ...route, ...band, segments };
  });
  const widths = routes.map(route => route.window?.width ?? 0);
  return { cycle, intersections, routes, min_width: Math.min(...widths), coverage: widths.filter(Boolean).length };
}

import { mod } from "./chart.js";

const AXES = ["ew", "ns"];
const AXIS_NAMES = { ew: "东西", ns: "南北" };
const COUNT = 4;
const DEFAULT_CYCLE = 120;
export const NODES = Array.from({ length: COUNT ** 2 }, (_, index) =>
  `${1 + Math.floor(index / COUNT)}-${1 + index % COUNT}`
);

export const ROUTES = AXES.flatMap(axis => Array.from({ length: COUNT }, (_, i) => {
  const row = i + 1;
  const nodes = axis === "ew"
    ? NODES.filter(id => id.startsWith(row + "-"))
    : NODES.filter(id => id.endsWith("-" + row));
  const directions = axis === "ew" ? ["东→西", "西→东"] : ["北→南", "南→北"];
  return [false, true].map((reverse, index) => {
    const order = reverse ? [...nodes].reverse() : nodes;
    const names = axis === "ew" ? ["Ta", "Tb", "Tc"] : ["Tx", "Ty", "Tz"];
    return {
      id: axis + row + (reverse ? "-reverse" : "-forward"),
      road: (axis === "ew" ? "东" : "北") + row,
      direction: directions[index],
      axis,
      nodes: order,
      edges: order.slice(0, -1).map((id, j) => id + ">" + order[j + 1]),
      names: reverse ? names.reverse() : names,
    };
  });
}).flat());

export function demo(cycle = DEFAULT_CYCLE) {
  const yellow = 3;
  const all_red = 1;
  const min_green = 15;
  const greenBudget = cycle - 2 * (yellow + all_red);
  const max_green = greenBudget - min_green;
  const scenario = {
    cycle,
    nodes: Object.fromEntries(NODES.map(node => [
      node, Object.fromEntries(AXES.map(axis => [
        axis, { yellow, all_red, min_green, max_green },
      ])),
    ])),
    travel: Object.fromEntries(ROUTES.flatMap(route => route.edges.map(edge => [edge, [29, 31]]))),
  };
  // Stagger the middle two intersections on each axis to balance both directions.
  const axisOffsets = [0, DEFAULT_CYCLE / 2, DEFAULT_CYCLE / 2, 0];
  const plan = Object.fromEntries(NODES.map((node, i) => {
    const row = Math.floor(i / COUNT);
    const column = i % COUNT;
    const offset = cycle === DEFAULT_CYCLE
      ? mod(axisOffsets[row] + axisOffsets[column], cycle)
      : 30 * ((row + column) % 2);
    return [node, {
      offset,
      ew_green: Math.floor(greenBudget / 2),
    }];
  }));
  return { scenario, plan, report: verify(scenario, plan) };
}

export class InputError extends Error {}

function checked(value, lower, upper, label) {
  if (!Number.isInteger(value) || value < lower || value > upper) {
    throw new InputError(`${label}须为 ${lower}–${upper} 的整数。`);
  }
  return value;
}

export const clearance = phase => phase.yellow + phase.all_red;
export const available = (cycle, node) => cycle - clearance(node.ew) - clearance(node.ns);

export function greenBounds(cycle, node, axis) {
  const other = node[axis === "ew" ? "ns" : "ew"];
  const group = node[axis];
  const budget = available(cycle, node);
  return [Math.max(group.min_green, budget - other.max_green), Math.min(group.max_green, budget - other.min_green)];
}

export function validateScenario(scenario) {
  const cycle = checked(scenario?.cycle, 4, 600, "公共周期");
  for (const id of NODES) {
    const node = scenario.nodes?.[id];
    for (const axis of AXES) {
      const phase = node?.[axis];
      const label = `路口 ${id} ${AXIS_NAMES[axis]}`;
      checked(phase?.yellow, 1, cycle - 1, label + "黄灯");
      checked(phase?.all_red, 0, cycle - 1, label + "全红");
      const minimum = checked(phase?.min_green, 1, cycle - 1, label + "最小绿灯");
      checked(phase?.max_green, minimum, cycle - 1, label + "最大绿灯");
    }
    const [low, high] = greenBounds(cycle, node, "ew");
    if (low > high) throw new InputError(`路口 ${id} 的相位时长无法组成 ${cycle} 秒周期。`);
  }
  for (const edge of ROUTES.flatMap(route => route.edges)) {
    const pair = scenario.travel?.[edge];
    const minimum = checked(pair?.[0], 1, 3600, `路段 ${edge} 最短车程`);
    checked(pair?.[1], minimum, 3600, `路段 ${edge} 最长车程`);
  }
}

export function editToGreen(scenario, edit) {
  if (edit === null) return null;
  const { node, axis, signal, seconds } = edit;
  if (!NODES.includes(node) || !AXES.includes(axis) || !["red", "green"].includes(signal)) {
    throw new InputError("请选择有效的路口、行车方向和信号灯类型。");
  }
  const cycle = scenario.cycle;
  const limits = scenario.nodes[node];
  const [low, high] = greenBounds(cycle, limits, axis);
  const label = `路口 ${node} ${AXIS_NAMES[axis]}`;
  const redBudget = cycle - limits[axis].yellow;
  const green = signal === "red"
    ? redBudget - checked(seconds, redBudget - high, redBudget - low, label + "红灯")
    : checked(seconds, low, high, label + "绿灯");
  return { node, ew_green: axis === "ew" ? green : available(cycle, limits) - green };
}

export function windowAt(scenario, plan, node, axis) {
  const timing = plan[node];
  const limits = scenario.nodes[node];
  if (axis === "ew") return [timing.offset, timing.ew_green];
  return [
    mod(timing.offset + timing.ew_green + clearance(limits.ew), scenario.cycle),
    available(scenario.cycle, limits) - timing.ew_green,
  ];
}

export function cumulative(scenario, route) {
  const offsets = [[0, 0]];
  for (const edge of route.edges) {
    const [lo, hi] = scenario.travel[edge];
    const [previousLo, previousHi] = offsets.at(-1);
    offsets.push([previousLo + lo, previousHi + hi]);
  }
  return offsets;
}

export function bandFor(scenario, plan, route) {
  const cycle = scenario.cycle;
  let allowed = [[0, cycle]];
  for (const [index, [lo, hi]] of cumulative(scenario, route).entries()) {
    const [start, green] = windowAt(scenario, plan, route.nodes[index], route.axis);
    const width = green - (hi - lo);
    if (width <= 0) return null;
    const a = mod(start - lo, cycle);
    const b = a + width;
    const copies = b > cycle ? [[0, b - cycle], [a, cycle]] : [[a, b]];
    allowed = allowed.flatMap(([from, to]) => copies.map(([left, right]) =>
      [Math.max(from, left), Math.min(to, right)]
    ).filter(([left, right]) => left < right));
    if (!allowed.length) return null;
  }
  allowed.sort(([a], [b]) => a - b);
  if (allowed.length > 1 && allowed[0][0] === 0 && allowed.at(-1)[1] === cycle) {
    allowed.push([allowed.pop()[0], cycle + allowed.shift()[1]]);
  }
  const [start, end] = allowed.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) || a[0] - b[0])[0];
  return { start, end, width: end - start };
}

export function phaseAt(scenario, plan, node, axis) {
  const cycle = scenario.cycle;
  const [start, green] = windowAt(scenario, plan, node, axis);
  const yellow = scenario.nodes[node][axis].yellow;
  const red = cycle - green - yellow;
  const [low, high] = greenBounds(cycle, scenario.nodes[node], axis);
  return {
    start, green, yellow, red, green_bounds: [low, high],
    red_bounds: [cycle - yellow - high, cycle - yellow - low],
    segments: [
      { state: "green", start, duration: green },
      { state: "yellow", start: mod(start + green, cycle), duration: yellow },
      { state: "red", start: mod(start + green + yellow, cycle), duration: red },
    ],
  };
}

export function startDelta(before, after, cycle, previousCycle) {
  if (cycle !== previousCycle) return after - before;
  const forward = mod(after - before, cycle);
  return forward <= cycle / 2 ? forward : forward - cycle;
}

function routeReport(scenario, plan, route, reference) {
  const cycle = scenario.cycle;
  const window = bandFor(scenario, plan, route);
  const arrivals = window ? cumulative(scenario, route).map(([lo, hi], index) => {
    const node = route.nodes[index];
    const [start, green] = windowAt(scenario, plan, node, route.axis);
    const earliest = window.start + lo;
    const latest = window.end + hi;
    const greenStart = earliest - mod(earliest - start, cycle);
    const greenEnd = greenStart + green;
    if (latest > greenEnd) throw new Error("Arrival envelope exceeds green");
    return {
      node, earliest, latest, green_start: greenStart, green_end: greenEnd,
      limiting: greenStart === earliest || greenEnd === latest,
    };
  }) : [];

  let cumulative_offset = 0;
  let cumulative_sketch = 0;
  const segments = route.edges.map((edge, i) => {
    const [start, end] = route.nodes.slice(i, i + 2);
    const [upstream, green] = windowAt(scenario, plan, start, route.axis);
    const [downstream] = windowAt(scenario, plan, end, route.axis);
    const travel = scenario.travel[edge];
    const offset = mod(downstream - upstream, cycle);
    const sketch = (travel[0] + travel[1]) / 2 + green;
    cumulative_offset += offset;
    cumulative_sketch += sketch;
    return { name: route.names[i], start, end, travel, offset, sketch, cumulative_offset, cumulative_sketch };
  });
  const bottlenecks = arrivals.filter(event => event.limiting).map(event => event.node);
  const result = { ...route, window, arrivals, bottlenecks, segments };
  if (reference) {
    const before = bandFor(reference.scenario, reference.plan, route);
    result.previous_width = before?.width ?? 0;
    result.delta_width = (window?.width ?? 0) - result.previous_width;
  }
  return result;
}

export function verify(scenario, plan, reference = null) {
  const cycle = scenario.cycle;
  const intersections = {};
  if (plan[NODES[0]]?.offset !== 0) throw new Error("Network clock does not match the anchor");
  for (const node of NODES) {
    checked(plan[node]?.offset, 0, cycle - 1, `路口 ${node} 启绿时刻`);
    const phases = {};
    for (const axis of AXES) {
      const phase = phaseAt(scenario, plan, node, axis);
      checked(phase.green, ...phase.green_bounds, `路口 ${node} ${AXIS_NAMES[axis]}绿灯`);
      if (reference) {
        const before = phaseAt(reference.scenario, reference.plan, node, axis);
        phase.delta = {
          start: startDelta(before.start, phase.start, cycle, reference.scenario.cycle),
          green: phase.green - before.green, red: phase.red - before.red, yellow: phase.yellow - before.yellow,
        };
      }
      phases[axis] = phase;
    }
    for (let tick = 0; tick < cycle; tick++) {
      const conflicts = AXES.filter(axis => {
        const lamps = phases[axis].segments.filter(s => mod(tick - s.start, cycle) < s.duration);
        if (lamps.length !== 1) throw new Error(`Incomplete phase at ${node}`);
        return lamps[0].state !== "red";
      });
      if (conflicts.length > 1) throw new Error(`Conflicting phases at ${node}`);
    }
    intersections[node] = phases;
  }
  const routes = ROUTES.map(route => routeReport(scenario, plan, route, reference));
  const widths = routes.map(route => route.window?.width ?? 0);
  return {
    cycle, intersections, routes, min_width: Math.min(...widths),
    coverage: widths.filter(Boolean).length, total_width: widths.reduce((a, b) => a + b, 0),
  };
}

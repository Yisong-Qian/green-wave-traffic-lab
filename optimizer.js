import { CpModel, CpSolverStatus } from "cpsat-js/portable";
import { mod } from "./public/chart.js";
import {
  NODES, ROUTES, available, bandFor, clearance, cumulative, editToGreen,
  greenBounds, validateScenario, verify, windowAt,
} from "./public/timing.js";

function initialCandidate(scenario, previous, edit) {
  return Object.fromEntries(NODES.map(node => {
    const [lo, hi] = greenBounds(scenario.cycle, scenario.nodes[node], "ew");
    const ew_green = edit?.node === node ? edit.ew_green : Math.max(lo, Math.min(hi, previous[node].ew_green));
    return [node, { offset: mod(previous[node].offset, scenario.cycle), ew_green }];
  }));
}

function refineCandidate(scenario, edit, plan) {
  const { cycle } = scenario;
  const widths = ROUTES.map(route => bandFor(scenario, plan, route)?.width ?? 0);
  const involved = Object.fromEntries(NODES.map(node =>
    [node, ROUTES.flatMap((route, i) => route.nodes.includes(node) ? [i] : [])]
  ));
  const shifts = [0, -1, 1, -2, 2, -3, 3];
  const quality = values => [
    values.filter(Boolean).length, Math.min(...values), values.reduce((sum, x) => sum + x, 0),
  ];
  const improved = (a, b) => a.some((x, i) => x > b[i] && a.slice(0, i).every((y, j) => y === b[j]));
  let best = quality(widths);
  let changed = false;
  for (let pass = 0; pass < 4; pass++) {
    changed = false;
    for (const node of NODES) {
      const timing = plan[node];
      const [low, high] = greenBounds(cycle, scenario.nodes[node], "ew");
      const choices = widths.slice();
      let selected = timing;
      for (const shift of node === NODES[0] ? [0] : shifts) {
        for (const growth of edit?.node === node ? [0] : shifts) {
          const green = timing.ew_green + growth;
          if ((!shift && !growth) || green < low || green > high) continue;
          plan[node] = { offset: mod(timing.offset + shift, cycle), ew_green: green };
          for (const i of involved[node]) choices[i] = bandFor(scenario, plan, ROUTES[i])?.width ?? 0;
          const score = quality(choices);
          if (!improved(score, best)) continue;
          best = score;
          selected = plan[node];
          for (const i of involved[node]) widths[i] = choices[i];
        }
      }
      plan[node] = selected;
      if (selected !== timing) changed = true;
    }
    if (!changed) break;
  }
  return plan;
}

function movement(model, label, difference, maximum, hint) {
  const change = model.newIntVar(0, maximum, label);
  model.add(change.ge(difference));
  model.add(change.ge(difference.negate()));
  model.addHint(change, Math.abs(hint));
  return change;
}

export function preview(solver, { scenario, plan: previous, reference_scenario: oldScenario, edit: rawEdit }, limit = 10) {
  validateScenario(scenario);
  const cycle = scenario.cycle;
  const reference = { scenario: oldScenario, plan: previous };
  const edit = editToGreen(scenario, rawEdit);
  const direct = initialCandidate(scenario, previous, edit);
  if (solver.refineSeed) refineCandidate(scenario, edit, direct);
  const bands = ROUTES.map(route => bandFor(scenario, direct, route));
  const directValid = bands.every(Boolean);
  const model = new CpModel("green-wave");
  const v = (low, high, name) => model.newIntVar(low, high, name);

  const narrowest = v(1, cycle - 1, "narrowest");
  const sameCycle = cycle === oldScenario.cycle;
  const maxChange = Math.max(cycle, oldScenario.cycle) - 1;
  const maxOffset = sameCycle ? Math.floor(cycle / 2) : maxChange;
  const sumWeight = 1 + NODES.length * 2 * (maxChange + maxOffset);
  const minWeight = (1 + ROUTES.length * (cycle - 1)) * sumWeight;
  let score = narrowest.times(minWeight);

  const nodes = {};
  for (const node of NODES) {
    const limits = scenario.nodes[node];
    const [lo, hi] = greenBounds(cycle, limits, "ew");
    const offset = v(0, cycle - 1, node + ".offset");
    const ewGreen = v(lo, hi, node + ".green");
    const nsRaw = offset.plus(ewGreen).plus(clearance(limits.ew));
    const nsStart = v(0, cycle - 1, node + ".nsStart");
    const wrap = model.newBoolVar(node + ".wrap");
    model.add(nsRaw.equals(nsStart.plus(wrap.times(cycle))));
    model.addHint(offset, direct[node].offset);
    model.addHint(ewGreen, direct[node].ew_green);
    const nsStartHint = direct[node].offset + direct[node].ew_green + clearance(limits.ew);
    model.addHint(nsStart, mod(nsStartHint, cycle));
    model.addHint(wrap, Math.floor(nsStartHint / cycle));
    if (node === NODES[0]) model.add(offset.equals(0));
    if (edit?.node === node) model.add(ewGreen.equals(edit.ew_green));

    nodes[node] = {
      ew: { start: offset, green: ewGreen },
      ns: { start: nsStart, green: ewGreen.negate().plus(available(cycle, limits)) },
    };
    for (const [axis, { start, green }] of Object.entries(nodes[node])) {
      const [oldStart, oldGreen] = windowAt(oldScenario, previous, node, axis);
      const [newStart, newGreen] = windowAt(scenario, direct, node, axis);
      let offsetDiff = start.minus(oldStart);
      let offsetHint = newStart - oldStart;
      if (sameCycle) {
        const lap = v(-1, 1, node + "." + axis + ".moveLap");
        offsetDiff = offsetDiff.plus(lap.times(cycle));
        const lapHint = Math.floor(-offsetHint / cycle + 0.5);
        model.addHint(lap, lapHint);
        offsetHint += cycle * lapHint;
      }
      const label = node + "." + axis;
      const elapsed = movement(model, label + ".shift", offsetDiff, maxOffset, offsetHint);
      const duration = movement(model, label + ".length", green.minus(oldGreen), maxChange, newGreen - oldGreen);
      score = score.minus(elapsed).minus(duration);
    }
  }

  const widths = [];
  for (const [i, route] of ROUTES.entries()) {
    const departure = v(0, cycle - 1, route.id + ".departure");
    const width = v(1, cycle - 1, route.id + ".width");
    widths.push(width);
    model.add(narrowest.le(width));
    score = score.plus(width.times(sumWeight));
    const band = directValid ? bands[i] : null;
    if (band) {
      model.addHint(departure, band.start);
      model.addHint(width, band.width);
    }

    for (const [j, [lo, hi]] of cumulative(scenario, route).entries()) {
      const node = route.nodes[j];
      const { start, green } = nodes[node][route.axis];
      const lap = Math.floor(lo / cycle);
      const copy = v(lap - 1, lap + 1, route.id + "." + node + ".lap");
      const greenStart = start.plus(copy.times(cycle));
      model.add(greenStart.le(departure.plus(lo)));
      model.add(departure.plus(width).plus(hi).le(greenStart.plus(green.times(1))));
      model.add(width.le(green.minus(hi - lo)));
      if (band) {
        const [base] = windowAt(scenario, direct, node, route.axis);
        model.addHint(copy, Math.floor((band.start + lo - base) / cycle));
      }
    }
  }

  if (directValid) {
    const min = Math.min(...bands.map(band => band.width));
    model.addHint(narrowest, min);
    model.add(narrowest.ge(min));
  }

  model.maximize(score);
  const response = solver.solve(model, { numWorkers: 1, maxTimeInSeconds: limit });
  const status = response.status;
  if (status === CpSolverStatus.MODEL_INVALID) throw new Error(response.response?.solutionInfo || "Invalid CP-SAT model");
  if (status === CpSolverStatus.INFEASIBLE) {
    if (directValid) throw new Error("Solver disagrees with verified seed");
    return { status: "infeasible", message: "在当前约束下，无法让 16 个直行方向同时保有至少 1 秒绿波。" };
  }

  const optimal = status === CpSolverStatus.OPTIMAL;
  let plan;
  if (optimal || status === CpSolverStatus.FEASIBLE) {
    plan = Object.fromEntries(NODES.map(id => [id, {
      offset: response.value(nodes[id].ew.start),
      ew_green: response.value(nodes[id].ew.green),
    }]));
  } else if (directValid) {
    plan = direct;
  } else {
    return { status: "timeout", message: "在限时内未找到满足全网绿波约束的配时。当前方案仍可使用。" };
  }

  let report = verify(scenario, plan, reference);
  if (!optimal && directValid) {
    const fallback = verify(scenario, direct, reference);
    if (fallback.min_width > report.min_width || (
      fallback.min_width === report.min_width && fallback.total_width > report.total_width
    )) {
      plan = direct;
      report = fallback;
    }
  }
  if (report.coverage !== ROUTES.length || (edit && plan[edit.node].ew_green !== edit.ew_green)) {
    throw new Error("Independent plan verification failed");
  }
  if (optimal && (report.min_width !== response.value(narrowest)
      || report.total_width !== widths.reduce((sum, width) => sum + response.value(width), 0))) {
    throw new Error("Solver disagrees with independently verified bandwidth");
  }
  return {
    status: optimal ? "optimal" : "feasible",
    message: optimal ? "已确认最优配时。" : "已复核可行配时，最优性尚未确认。",
    plan, report,
  };
}

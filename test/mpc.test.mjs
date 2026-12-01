import assert from "node:assert/strict";
import { test } from "node:test";
import { createSchedule, evaluateMpc, initialSplits, mpcReport, reviewMpc, searchMpc } from "../public/mpc.js";
import { demo, NODES } from "../public/timing.js";
import { buildTraffic, createTraffic, trafficAt } from "../public/traffic.js";

const normal = { at: 0, intervals: { ew: 12, ns: 12 } };

test("the unchanged MPC schedule recreates fixed traffic with identical demand", () => {
  const { scenario, plan, report } = demo();
  const schedule = createSchedule(scenario, plan, []);
  const fixed = createTraffic(report, normal.intervals);
  const rolling = buildTraffic(report, [normal], fixed.horizon, schedule.nextGreen);
  assert.deepEqual(rolling.flows, fixed.flows);
  assert.deepEqual(trafficAt(rolling, 55), trafficAt(fixed, 55));
});

test("a north-south rush lowers predicted cost while preserving prior movement and safety", () => {
  const { scenario, plan, report } = demo();
  const cycle = scenario.cycle;
  const initial = initialSplits(plan);
  const rush = { at: cycle, intervals: { ew: 20, ns: 5 } };
  const input = { scenario, plan, report, cycles: [initial], demand: [normal, rush] };
  const decision = reviewMpc(input, searchMpc(input, 5000));
  assert.equal(decision.status, "improved");
  assert.ok(decision.after.cost < decision.before.cost);
  assert.ok(decision.changed.some(node => decision.split[node] < initial[node]));

  const original = createSchedule(scenario, plan, [initial]);
  const proposed = createSchedule(scenario, plan, [initial, decision.split]);
  const before = buildTraffic(report, [normal], cycle * 5, original.nextGreen);
  const after = buildTraffic(report, [normal, rush], cycle * 5, proposed.nextGreen);
  for (const time of [0, 55, 119.9]) {
    assert.deepEqual(trafficAt(after, time), trafficAt(before, time));
  }
  for (const node of NODES) {
    const boundary = cycle + plan[node].offset;
    for (let time = 0; time <= cycle * 3; time++) {
      const ew = proposed.signal(node, "ew", time);
      const ns = proposed.signal(node, "ns", time);
      assert.ok(ew === "red" || ns === "red", `${node} @ ${time}`);
      if (time < boundary) assert.equal(ns, original.signal(node, "ns", time));
    }
    assert.equal(proposed.signal(node, "ew", boundary - 1), "red");
    assert.equal(proposed.signal(node, "ns", boundary - 1), "red");
    assert.equal(proposed.signal(node, "ew", boundary), "green");
    assert.equal(proposed.phase(node, "ew", boundary).green, decision.split[node]);
  }
  for (const { route, vehicles } of after.flows) {
    for (const [index, vehicle] of vehicles.entries()) {
      for (const [indexAt, stop] of vehicle.stops.entries()) {
        assert.equal(proposed.signal(stop.node, route.axis, stop.pass), "green");
        if (index) assert.ok(stop.pass - vehicles[index - 1].stops[indexAt].pass >= 2);
      }
    }
  }
  assert.ok(trafficAt(after, 240).totalWait >= trafficAt(after, 119.9).totalWait);
});

test("fixed and rolling timing can be compared over five cycles with the same departures", () => {
  const { scenario, plan, report } = demo();
  const cycle = scenario.cycle;
  const demand = [normal, { at: cycle, intervals: { ew: 20, ns: 5 } }];
  const cycles = [];
  for (let epoch = 0; epoch < 5; epoch++) {
    const input = { scenario, plan, report, cycles, demand: demand.filter(event => event.at <= epoch * cycle) };
    cycles.push(reviewMpc(input, searchMpc(input, 5000)).split);
  }
  const horizon = 5 * cycle;
  const fixed = buildTraffic(report, demand, horizon);
  const rolling = buildTraffic(report, demand, horizon, createSchedule(scenario, plan, cycles).nextGreen);
  const departures = traffic => traffic.flows.map(flow => flow.vehicles.map(vehicle => vehicle.departure));
  assert.deepEqual(departures(fixed), departures(rolling));
  const before = trafficAt(fixed, horizon);
  const after = trafficAt(rolling, horizon);
  assert.ok(after.totalWait < before.totalWait);
  assert.ok(after.exited > before.exited);
});

test("timeout, invalid, and non-improving candidates keep the previously verified split", () => {
  const base = demo();
  const initial = initialSplits(base.plan);
  const input = { ...base, cycles: [], demand: [normal] };
  for (const [candidate, expected] of [
    [searchMpc(input, 0), "timeout"], [null, "error"], [{ status: "improved", split: { ...initial, "1-1": 0 } }, "error"],
    [{ status: "improved", split: initial }, "error"], [{ status: "unchanged", split: initial }, "unchanged"],
  ]) {
    const result = reviewMpc(input, candidate);
    assert.equal(result.status, expected);
    assert.deepEqual(result.split, initial);
    assert.deepEqual(result.before, result.after);
    assert.deepEqual(result.changed, []);
  }
});

test("the dynamic report can expose a route without a green wave", () => {
  const { scenario, plan, report } = demo();
  const eastGreen = Object.fromEntries(NODES.map(node => [node, 97]));
  const schedule = createSchedule(scenario, plan, [eastGreen]);
  const updated = mpcReport(scenario, report, schedule, 80, 0);
  assert.equal(updated.min_width, 0);
  assert.ok(updated.coverage < 16);
  for (const route of updated.routes.filter(route => route.window)) {
    for (const { node, earliest, latest } of route.arrivals) {
      assert.ok(schedule.greenWindows(node, route.axis, earliest, latest)
        .some(([start, end]) => earliest >= start && latest <= end));
    }
  }
  const traffic = evaluateMpc({ scenario, plan, report, cycles: [], demand: [normal] }, eastGreen);
  assert.equal(traffic.cost, traffic.wait + (scenario.cycle / 4) * traffic.queued + traffic.change);
});

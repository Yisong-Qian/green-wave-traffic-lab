import assert from "node:assert/strict";
import { test } from "node:test";
import { demo } from "../public/timing.js";
import { createTraffic, PASS_GAP, trafficAt } from "../public/traffic.js";
import { signalAt } from "../public/vehicle.js";

test("three vehicles queue on east 1 and leave the stop line two seconds apart", () => {
  const { report } = demo();
  const traffic = createTraffic(report, { ew: 12, ns: 12 });
  const first = traffic.flows.find(({ route }) => route.id === "ew1-forward");
  assert.equal(traffic.horizon, 600);
  assert.deepEqual(first.vehicles.slice(0, 3).map(vehicle => vehicle.departure), [0, 12, 24]);
  assert.deepEqual(first.vehicles.slice(0, 3).map(({ stops }) => stops[1]), [
    { node: "1-2", arrival: 30, pass: 60 },
    { node: "1-2", arrival: 42, pass: 62 },
    { node: "1-2", arrival: 54, pass: 64 },
  ]);
  for (const [time, expected] of [[59.9, 3], [60, 2], [62, 1], [64, 0]]) {
    const { flows } = trafficAt(traffic, time);
    assert.equal(flows.find(({ route }) => route.id === first.route.id).queues[1], expected);
  }
});

test("all straight directions observe their axis interval, lane order, and green lights", () => {
  const { report } = demo();
  const intervals = { ew: 5, ns: 17 };
  const traffic = createTraffic(report, intervals);
  assert.equal(traffic.flows.length, 16);
  assert.throws(() => createTraffic(report, { ew: 4, ns: 17 }), RangeError);
  let carriedQueue = false;
  for (const { route, vehicles } of traffic.flows) {
    const interval = intervals[route.axis];
    assert.ok(vehicles[0].departure < interval);
    assert.ok(vehicles.at(-1).departure >= traffic.horizon - interval);
    for (const [index, vehicle] of vehicles.entries()) {
      const previous = vehicles[index - 1];
      if (previous) assert.equal(vehicle.departure - previous.departure, interval);
      for (const [j, stop] of vehicle.stops.entries()) {
        assert.equal(signalAt(report.intersections[stop.node][route.axis], stop.pass, report.cycle), "green");
        assert.ok(stop.pass >= stop.arrival);
        if (previous) assert.ok(stop.pass >= previous.stops[j].pass + PASS_GAP);
        carriedQueue ||= Math.floor(stop.arrival / report.cycle) < Math.floor(stop.pass / report.cycle);
      }
    }
  }
  assert.equal(carriedQueue, true);
});

test("scrubbing yields deterministic queues and counts vehicles only after exit", () => {
  const { report } = demo();
  const traffic = createTraffic(report, { ew: 12, ns: 12 });
  const at54 = trafficAt(traffic, 54);
  const at600 = trafficAt(traffic, 600);
  const exits = traffic.flows.flatMap(({ vehicles }) => vehicles.map(vehicle => vehicle.exit));
  const earliest = Math.min(...exits);
  assert.equal(trafficAt(traffic, earliest - 0.1).exited, 0);
  assert.ok(trafficAt(traffic, earliest).exited > 0);
  assert.equal(at600.exited, exits.filter(time => time <= 600).length);
  assert.equal(at54.waiting, at54.flows.reduce((sum, flow) => sum + flow.queues.reduce((a, b) => a + b), 0));
  assert.deepEqual(trafficAt(traffic, 54), at54);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { progressionProbe } from "../public/chart.js";
import { demo } from "../public/timing.js";
import { EXIT_SECONDS, redWaitDeparture, signalAt, vehicleAt } from "../public/vehicle.js";

test("the default replay holds at the downstream red and moves on green", () => {
  const { report } = demo();
  const route = report.routes.find(item => item.id === "ew1-forward");
  const departure = redWaitDeparture(report, route);
  assert.equal(departure, 0);
  const probe = progressionProbe(report, route, departure);
  assert.deepEqual(probe[1], { node: "1-2", arrival: 30, pass: 60 });
  assert.deepEqual(vehicleAt(probe, 30), { kind: "waiting", index: 1, progress: 0 });
  assert.deepEqual(vehicleAt(probe, 59.9), vehicleAt(probe, 30));
  assert.deepEqual(vehicleAt(probe, 60), { kind: "crossing", index: 1, progress: 0 });
  assert.equal(vehicleAt(probe, 60.5).progress, 0.5);
  assert.equal(vehicleAt(probe, 75).kind, "travel");
  assert.deepEqual(probe.at(-1), { node: "1-4", arrival: 120, pass: 120 });
  assert.equal(vehicleAt(probe, 120).kind, "crossing");
  assert.equal(vehicleAt(probe, 120 + EXIT_SECONDS).kind, "finished");
});

test("the green-wave and red examples work on both axes and in reverse", () => {
  const { report } = demo();
  for (const route of report.routes) {
    const green = progressionProbe(report, route, route.window.start);
    assert.deepEqual(green.map(stop => stop.node), route.nodes);
    assert.ok(green.every(stop => stop.arrival === stop.pass), route.id);
    const red = progressionProbe(report, route, redWaitDeparture(report, route));
    assert.ok(red.slice(1).some(stop =>
      signalAt(report.intersections[stop.node][route.axis], stop.arrival, report.cycle) === "red"), route.id);
  }
});

test("the red example can fall back to waiting at the first stop line", () => {
  const { report } = demo();
  const route = report.routes.find(item => item.id === "ew1-forward");
  const alignedRoute = {
    ...route,
    segments: route.segments.map((segment, i) => ({ ...segment, travel: i === 1 ? [120, 120] : [60, 60] })),
  };
  const departure = redWaitDeparture(report, alignedRoute);
  assert.equal(departure, 59);
  const [first, ...downstream] = progressionProbe(report, alignedRoute, departure);
  assert.equal(signalAt(report.intersections[first.node].ew, first.arrival, report.cycle), "red");
  assert.ok(downstream.every(stop => stop.pass === stop.arrival));
});

test("starting at green end waits through yellow and red until the next cycle", () => {
  const { report } = demo();
  const route = report.routes.find(item => item.id === "ew1-forward");
  const phase = report.intersections["1-1"].ew;
  const probe = progressionProbe(report, route, 56);
  assert.equal(signalAt(phase, 56, 120), "yellow");
  assert.equal(signalAt(phase, 59, 120), "red");
  assert.equal(signalAt(phase, 120, 120), "green");
  assert.equal(vehicleAt(probe, 55.9), null);
  assert.equal(vehicleAt(probe, 56).kind, "waiting");
  assert.equal(vehicleAt(probe, 119.9).kind, "waiting");
  assert.equal(vehicleAt(probe, 120).kind, "crossing");
});

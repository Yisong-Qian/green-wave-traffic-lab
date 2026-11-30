import assert from "node:assert/strict";
import { test } from "node:test";
import { CpSolver, CpSolverStatus } from "cpsat-js/portable";
import { preview } from "../optimizer.js";
import { browserSolver } from "../browser-solver.js";
import { NODES, bandFor, demo, editToGreen } from "../public/timing.js";

const solver = await CpSolver.create();
const input = (base, edit, scenario = base.scenario) =>
  ({ scenario, plan: base.plan, reference_scenario: base.scenario, edit });

test("demo parity and the corner edit", () => {
  const base = demo(60);
  assert.equal(base.report.min_width, 20);
  assert.equal(base.report.coverage, 16);
  const result = preview(solver, input(base, { node: "1-1", axis: "ew", signal: "green", seconds: 31 }));
  assert.equal(result.status, "optimal");
  assert.equal(result.report.min_width, 15);
  assert.equal(result.report.coverage, 16);
  assert.equal(result.report.intersections["1-1"].ew.green, 31);
  assert.equal(result.report.intersections["1-1"].ns.green, 21);
});

test("every direction and signal at every junction", () => {
  const base = demo(60);
  for (const node of NODES) {
    for (const axis of ["ew", "ns"]) {
      for (const signal of ["green", "red"]) {
        const seconds = signal === "green" ? 27 : 32;
        const result = preview(solver, input(base, { node, axis, signal, seconds }));
        assert.ok(result.plan, `${node} ${axis} ${signal}`);
        assert.equal(result.report.coverage, 16);
        assert.equal(result.report.intersections[node][axis][signal], seconds);
      }
    }
  }
});

test("configuration changes and infeasible edits", () => {
  const base = demo(60);
  const scenario = structuredClone(base.scenario);
  scenario.nodes["1-1"].ew.yellow = 4;
  scenario.travel["1-1>1-2"] = [28, 31];
  const result = preview(solver, input(base, null, scenario));
  assert.deepEqual(result.report.routes[0].segments[0].travel, [28, 31]);
  assert.deepEqual(result.report.routes[1].segments[2].travel, [29, 31]);
  assert.equal(result.report.intersections["1-1"].ew.delta.yellow, 1);
  scenario.travel["1-1>1-2"] = [29, 82];
  assert.equal(preview(solver, input(base, null, scenario)).status, "infeasible");
  assert.equal(preview({ solve: () => ({ status: CpSolverStatus.UNKNOWN }) }, input(base, null, scenario)).status, "timeout");
  assert.equal(base.report.min_width, 20);
  assert.throws(() => editToGreen(base.scenario, { node: "1-1", axis: "ew", signal: "red", seconds: 43 }), /20–42/);
});

test("wraparound and long travel", () => {
  const { scenario, plan } = demo(60);
  scenario.travel["1-2>1-3"] = [140, 140];
  plan["1-2"] = { offset: 56, ew_green: 22 };
  plan["1-3"] = { offset: 16, ew_green: 22 };
  const route = { axis: "ew", nodes: ["1-2", "1-3"], edges: ["1-2>1-3"] };
  assert.deepEqual(bandFor(scenario, plan, route), { start: 56, end: 78, width: 22 });
});

test("lightweight web solver verifies the edit and updates neighboring timings", () => {
  const base = demo(60);
  const edit = { node: "1-1", axis: "ew", signal: "green", seconds: 31 };
  const result = preview(browserSolver, input(base, edit), 0.5);
  assert.ok(result.plan);
  assert.equal(result.report.min_width, 15);
  assert.equal(result.report.coverage, 16);
  assert.equal(result.report.intersections["1-1"].ns.green, 21);
  assert.ok(NODES.slice(1).some(node => {
    const before = base.plan[node];
    const after = result.plan[node];
    return before.offset !== after.offset || before.ew_green !== after.ew_green;
  }));
  const bad = structuredClone(base.scenario);
  bad.travel["1-1>1-2"] = [29, 82];
  assert.equal(preview(browserSolver, input(base, null, bad), 0.5).status, "infeasible");
});

test("the two-minute default covers every direction and can be edited", () => {
  const base = demo();
  assert.equal(base.report.cycle, 120);
  assert.equal(base.report.coverage, 16);
  assert.equal(base.report.min_width, 21);
  assert.ok(base.report.routes.every(route => route.window?.width === 21));
  const { ew, ns } = base.report.intersections["1-1"];
  assert.equal(ew.green, 56);
  assert.equal(ns.start, 60);
  assert.equal(ns.green, 56);
  const edit = { node: "1-1", axis: "ew", signal: "green", seconds: 61 };
  const result = preview(browserSolver, input(base, edit), 0.5);
  assert.ok(result.plan);
  assert.equal(result.report.cycle, 120);
  assert.equal(result.report.coverage, 16);
  assert.equal(result.report.intersections["1-1"].ew.green, 61);
  assert.equal(result.report.intersections["1-1"].ns.start, 65);
  assert.equal(result.report.intersections["1-1"].ns.green, 51);
});

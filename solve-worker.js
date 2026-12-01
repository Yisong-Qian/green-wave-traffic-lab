import { CpSolver } from "cpsat-js/portable";
import { browserSolver } from "./browser-solver.js";
import { preview } from "./optimizer.js";
import { InputError } from "./public/timing.js";

self.onmessage = async ({ data }) => {
  try {
    let solver = browserSolver;
    if (data.priority_route) {
      try {
        solver = await CpSolver.create({ locateFile: path => new URL(path, import.meta.url).href });
      } catch (error) {
        console.warn("Using the lightweight solver after CP-SAT failed to load", error);
      }
    }
    self.postMessage(preview(solver, data, solver === browserSolver ? 3 : 10));
  } catch (error) {
    if (!(error instanceof InputError)) console.error(error);
    self.postMessage({
      status: error instanceof InputError ? "invalid" : "error",
      message: error instanceof InputError ? error.message : "配时计算或复核失败，当前方案仍可使用。",
    });
  }
};

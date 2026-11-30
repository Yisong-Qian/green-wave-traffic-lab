import { browserSolver } from "./browser-solver.js";
import { preview } from "./optimizer.js";
import { InputError } from "./public/timing.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage(preview(browserSolver, data, 3));
  } catch (error) {
    if (!(error instanceof InputError)) console.error(error);
    self.postMessage({
      status: error instanceof InputError ? "invalid" : "error",
      message: error instanceof InputError ? error.message : "配时计算或复核失败，当前方案仍可使用。",
    });
  }
};

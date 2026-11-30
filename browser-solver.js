import { CpSolverStatus } from "cpsat-js/portable";
import { solve } from "yalps";

// Reuse the same integer model and independent verifier in the lightweight web
// solver. Every model row is linear. Domain lower bounds shift the variables to
// the nonnegative form used by the simplex tableau.
export const browserSolver = {
  refineSeed: true,
  solve(model, { maxTimeInSeconds }) {
    const proto = model.toProto();
    const constraints = new Map();
    const variables = new Map();
    const low = proto.variables.map(variable => Number(variable.domain[0]));
    const integers = [];
    for (const [i, variable] of proto.variables.entries()) {
      const key = "bound" + i;
      const upper = Number(variable.domain[1]) - low[i];
      constraints.set(key, { max: upper });
      variables.set(i, new Map([[key, 1]]));
      if (upper > 0 && /\.(offset|green|wrap|lap|moveLap)$/.test(variable.name)) integers.push(i);
    }
    const int64Limit = 1n << 62n;
    for (const [i, row] of proto.constraints.entries()) {
      if (row.constraint.case !== "linear" || row.enforcementLiteral.length) {
        throw new Error("Browser solver needs unconditional linear rows");
      }
      const { vars, coeffs, domain } = row.constraint.value;
      const name = "row" + i;
      let shift = 0;
      for (const [j, v] of vars.entries()) {
        const coefficient = Number(coeffs[j]);
        variables.get(v).set(name, coefficient);
        shift += coefficient * low[v];
      }
      const bounds = {};
      if (domain[0] > -int64Limit) bounds.min = Number(domain[0]) - shift;
      if (domain[1] < int64Limit) bounds.max = Number(domain[1]) - shift;
      constraints.set(name, bounds);
    }
    const { vars, coeffs, scalingFactor } = proto.objective;
    for (const [i, variable] of vars.entries()) {
      variables.get(variable).set("score", Number(coeffs[i]) * scalingFactor);
    }
    const result = solve({
      variables, constraints, integers, direction: "maximize", objective: "score",
    }, { timeout: maxTimeInSeconds * 1000, maxIterations: 20000 });
    const values = new Map(result.variables);
    const status = result.status === "optimal" ? CpSolverStatus.OPTIMAL
      : result.status === "infeasible" ? CpSolverStatus.INFEASIBLE
      : result.status === "timedout" && Number.isFinite(result.result)
        ? CpSolverStatus.FEASIBLE : CpSolverStatus.UNKNOWN;
    return { status, value: variable => Math.round(low[variable.index] + (values.get(variable.index) || 0)) };
  },
};

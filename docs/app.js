import { mod, progressionProbe, Timeline } from "./chart.js";
import { demo } from "./timing.js";
import { EXIT_SECONDS, redWaitDeparture, signalAt, vehicleAt } from "./vehicle.js";
import { buildTraffic, createTraffic, TRAFFIC_CYCLES } from "./traffic.js";
import { routeLayout, setPosition, TrafficMap } from "./traffic-map.js";
import { createSchedule, mpcReport, reviewMpc } from "./mpc.js";

const $ = id => document.getElementById(id);
const AXES = { ew: "东西", ns: "南北" };
const LIGHTS = { green: "绿灯", yellow: "黄灯", red: "红灯" };
const LAMP_ORDER = ["red", "yellow", "green"];
const GRID_SIZE = 4;
const mapButtons = new Map();
const roadLabels = new Map();
const stopLines = [];
let vehicleLayout;
const state = {
  active: null, preview: null, busy: false, route: "ew1-forward", node: "1-1",
  time: 0, horizon: 0, playing: false, frame: null, probe: null, mode: "traffic", traffic: null, mpc: null,
};
const view = () => state.preview || state.active;
const displayReport = () => state.mpc?.display ?? state.mpc?.base.report ?? view().report;
const manualPreview = () => Boolean(state.preview && !state.mpc);
const selectedRoute = () => displayReport().routes.find(route => route.id === state.route);
const gridPosition = index => index * 100 / (GRID_SIZE - 1);
const coord = node => node.split("-").map(index => gridPosition(Number(index) - 1));
const format = value => Number.isInteger(value) ? String(value) : value.toFixed(1);
const signed = value => value > 0 ? "+" + value : String(value);
const timeText = value => format(value) + " 秒";
const windowText = band => band ? `${band.start}–${band.end} 秒` : "无";
const chart = new Timeline($("chart"), time => {
  if (state.mode === "traffic") seek(time);
  else chooseDeparture(time);
});
const trafficMap = new TrafficMap($("map-traffic"), $("map-roads"), mapButtons);

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function buildMap() {
  const roads = $("map-roads");
  const picker = $("node-select");
  for (let i = 0; i < GRID_SIZE; i++) {
    const stopLine = make("span", "stop-line");
    $("map-stop-lines").append(stopLine);
    stopLines.push(stopLine);
    for (const [orientation, name] of [["horizontal", "东" + (i + 1)], ["vertical", "北" + (i + 1)]]) {
      const road = make("div", "road " + orientation);
      road.style.setProperty("--position", gridPosition(i) + "%");
      road.setAttribute("aria-hidden", "true");
      const label = make("span", "road-label " + orientation, name);
      label.style.setProperty("--position", gridPosition(i) + "%");
      roads.append(road, label);
      roadLabels.set(name, label);
    }
  }
  for (const node of Object.keys(state.active.report.intersections).sort()) {
    const option = make("option", "", node);
    option.value = node;
    picker.append(option);
    const button = make("button", "junction");
    button.type = "button";
    button.dataset.node = node;
    const [row, column] = coord(node);
    button.style.setProperty("--row", row + "%");
    button.style.setProperty("--col", column + "%");
    const heads = {};
    for (const [axis, name] of Object.entries(AXES)) {
      const group = make("span", "signal-group");
      group.setAttribute("aria-hidden", "true");
      const head = make("span", "signal-head");
      head.append(...LAMP_ORDER.map(color => make("span", "signal-lamp " + color)));
      group.append(make("span", "signal-direction", name), head);
      button.append(group);
      heads[axis] = head;
    }
    button.append(make("span", "junction-name", node));
    button.addEventListener("click", () => selectNode(node));
    roads.append(button);
    mapButtons.set(node, { button, heads });
  }
}

function paintMetric(id, value, unit) {
  const el = $(id);
  el.replaceChildren(document.createTextNode(value));
  if (unit) el.append(make("span", "", unit));
}

function renderMetrics() {
  const report = displayReport();
  paintMetric("metric-width", report.min_width, "秒");
  paintMetric("metric-coverage", report.coverage, "/ " + report.routes.length);
  paintMetric("metric-cycle", report.cycle, "秒");
  const change = report.min_width - state.active.report.min_width;
  $("metric-delta").textContent = manualPreview() && change ? signed(change) + " 秒" : "";
  $("metric-delta").className = change > 0 ? "positive" : "negative";
  const status = $("plan-status");
  status.classList.toggle("preview", manualPreview());
  status.replaceChildren(make("i"), document.createTextNode(state.mpc ? "MPC 滚动配时" : manualPreview() ? "方案预览" : "当前方案"));
}

function renderMap() {
  const route = selectedRoute();
  $("map-roads").dataset.axis = route.axis;
  const highlight = $("map-highlight");
  highlight.className = route.axis === "ew" ? "horizontal" : "vertical";
  const values = coord(route.nodes[0]);
  highlight.style.setProperty("--position", values[route.axis === "ew" ? 0 : 1] + "%");
  for (const [name, label] of roadLabels) label.classList.toggle("active", name === route.road);
  const decision = state.mpc?.decisions[mpcEpoch()];
  for (const [node, { button }] of mapButtons) {
    button.setAttribute("aria-pressed", String(state.node === node));
    button.classList.toggle("on-route", route.nodes.includes(node));
    const phases = displayReport().intersections[node];
    const changed = state.mpc ? decision?.changed.includes(node)
      : manualPreview() && Object.values(phases).some(phase => Object.values(phase.delta).some(Boolean));
    button.classList.toggle("changed", Boolean(changed));
  }
}

function renderEditor() {
  const [row, column] = state.node.split("-");
  $("node-select").value = state.node;
  $("selected-roads").textContent = "东" + row + " × 北" + column;
  $("phase-cards").replaceChildren(...Object.entries(AXES).map(([axis, name]) => {
    const card = make("div", "phase-card");
    const heading = make("header");
    const light = make("span", "light");
    light.id = "light-" + axis;
    heading.append(make("span", "", name + "直行"), light);
    card.append(heading);
    const phase = displayReport().intersections[state.node][axis];
    for (const [key, title] of [["start", "启绿"], ["green", "绿灯时长"], ["red", "红灯时长"]]) {
      const line = make("p");
      const previous = state.active.report.intersections[state.node][axis][key];
      const value = manualPreview() && previous !== phase[key]
        ? previous + " → " + phase[key] + " 秒" : timeText(phase[key]);
      line.append(make("span", "", title), make("strong", "", value));
      card.append(line);
    }
    return card;
  }));
  if (!state.mpc) renderEditBounds();
}

function renderEditBounds() {
  const axis = $("axis").value;
  const directions = state.active.report.routes.filter(route => route.axis === axis && route.nodes.includes(state.node));
  const priority = $("priority-route");
  const route = directions.find(item => item.id === priority.value)
    ?? directions.find(item => item.id === state.route) ?? directions[0];
  priority.replaceChildren(...directions.map(item => new Option(item.road + " · " + item.direction, item.id)));
  priority.value = route.id;
  const phase = state.active.report.intersections[state.node][axis];
  const key = $("signal").value;
  const [minimum, maximum] = phase[key + "_bounds"];
  const field = $("seconds");
  field.min = minimum;
  field.max = maximum;
  field.value = state.preview?.scenario === state.active.scenario
    ? view().report.intersections[state.node][axis][key] : phase[key];
  $("bounds").textContent = "可输入 " + minimum + "–" + maximum + " 秒";
}

function chooseDeparture(time) {
  if (!state.active) return;
  $("departure").value = mod(time, view().report.cycle);
}

function renderCorridor() {
  const report = displayReport();
  const route = selectedRoute();
  const axisRoutes = report.routes.filter(item => item.axis === route.axis);
  const roads = [...new Set(axisRoutes.map(item => item.road))];
  const directions = axisRoutes.filter(item => item.road === route.road);
  $("route-axis").value = route.axis;
  $("route-road").replaceChildren(...roads.map(road => new Option(road, road)));
  $("route-road").value = route.road;
  $("route-direction").replaceChildren(...directions.map(item => new Option(item.direction, item.id)));
  $("route-direction").value = route.id;

  const label = route.road + " · " + route.direction;
  for (const id of ["route-tag", "chart-route-tag"]) {
    const tag = $(id);
    if (tag.textContent !== label) tag.textContent = label;
  }
  if (!state.mpc) {
    $("departure").max = report.cycle - 1;
    const redDeparture = redWaitDeparture(report, route);
    $("red-example").disabled = redDeparture === null;
    $("red-example").value = redDeparture ?? "";
    $("green-example").disabled = !route.window;
    $("green-example").value = route.window?.start ?? "";
    chooseDeparture(redDeparture ?? route.window?.start ?? 0);
  }
  renderRouteDetails();
  if (state.mode === "probe") layoutVehicle();
  renderTimeline();
}

function renderRouteDetails() {
  const report = displayReport();
  const route = selectedRoute();
  const caption = $("wave-caption");
  const label = state.mpc
    ? route.window ? "本周期预计绿波 " + windowText(route.window) : "本周期无绿波"
    : "出发窗口 " + windowText(route.window);
  caption.replaceChildren(make("strong", "", label));
  if (route.window) {
    let width = route.window.width + " 秒";
    if (manualPreview() && route.delta_width) width += "（" + signed(route.delta_width) + " 秒）";
    if (!state.mpc && route.window.end > report.cycle) width += " · 跨周期";
    caption.append(make("span", "help", width));
  }
  populateTables(report, route);
}

function playbackLimit() {
  if (state.mpc) return state.mpc.decisions.length * state.mpc.base.report.cycle;
  return state.probe ? state.probe.at(-1).pass + EXIT_SECONDS : state.horizon;
}

function setChart() {
  chart.set({ report: displayReport(), route: selectedRoute(), horizon: state.horizon,
    probe: state.probe, schedule: state.mpc?.schedule });
}

function renderTimeline() {
  const report = displayReport();
  const route = selectedRoute();
  if (state.mode === "traffic") {
    state.horizon = state.traffic?.horizon ?? report.cycle * TRAFFIC_CYCLES;
  } else {
    const longestTrip = route.segments.reduce((total, segment) => total + segment.travel[1], 0);
    const lastEnvelope = route.arrivals.at(-1)?.latest ?? 0;
    const end = state.probe ? playbackLimit() : 0;
    state.horizon = Math.ceil(Math.max(report.cycle + longestTrip, lastEnvelope + 1, end) / 10) * 10;
  }
  $("scrubber").max = state.mpc ? mpcSeekLimit() : state.horizon;
  state.time = Math.min(state.time, state.horizon);
  setChart();
  paint();
}

function paint() {
  if (!state.active) return;
  syncMpcDisplay();
  const report = displayReport();
  const schedule = state.mpc?.schedule;
  for (const [node, { button, heads }] of mapButtons) {
    const phases = report.intersections[node];
    const labels = [node];
    for (const [axis, name] of Object.entries(AXES)) {
      const value = schedule ? schedule.signal(node, axis, state.time) : signalAt(phases[axis], state.time, report.cycle);
      if (heads[axis].dataset.state !== value) heads[axis].dataset.state = value;
      labels.push(name + LIGHTS[value]);
      if (node === state.node) {
        const light = $("light-" + axis);
        if (light.dataset.state !== value) {
          light.dataset.state = value;
          light.replaceChildren(make("i", "dot " + value), document.createTextNode(LIGHTS[value]));
        }
      }
    }
    const label = labels.join("，");
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  }
  $("clock").value = state.time.toFixed(1) + " 秒";
  $("scrubber").value = state.time;
  chart.draw(state.time);
  if (state.mode === "traffic") {
    const { waiting, exited, totalWait } = trafficMap.draw(state.traffic, state.time, report, state.route, schedule?.signal);
    for (const [id, count] of [["traffic-waiting", waiting], ["traffic-exited", exited], ["traffic-delay", format(totalWait)]]) {
      const element = $(id);
      if (element.textContent !== String(count)) element.textContent = count;
    }
  } else {
    paintVehicle();
  }
}

function layoutVehicle() {
  const carLength = parseFloat(getComputedStyle($("map-roads")).getPropertyValue("--car-length"));
  const { heading, stops } = routeLayout(selectedRoute(), mapButtons, carLength);
  vehicleLayout = stops;
  for (const [index, line] of stopLines.entries()) {
    line.style.setProperty("--heading", heading);
    setPosition(line, stops[index].line);
  }
  $("map-vehicle").style.setProperty("--heading", heading);
}

function paintVehicle() {
  const marker = $("map-vehicle");
  const status = $("vehicle-status");
  const probe = state.probe;
  const frame = probe && vehicleAt(probe, state.time);
  let wait = "";
  let message = "";
  marker.hidden = !frame;

  if (frame) {
    const { index, kind, progress } = frame;
    const { approach, center, exit } = vehicleLayout[index];
    const node = probe[index].node;
    const next = probe[index + 1];
    let from = approach;
    let to = approach;
    if (kind === "waiting") {
      const { report } = view();
      wait = signalAt(report.intersections[node][selectedRoute().axis], state.time, report.cycle);
      message = `在 ${node} 等${LIGHTS[wait]}`;
    } else if (kind === "travel") {
      from = center;
      to = vehicleLayout[index + 1].approach;
      message = `驶向 ${next.node}`;
    } else {
      to = next ? center : exit;
      message = kind === "finished" ? `已通过 ${probe.length} 个路口` : `正在通过 ${node}`;
    }
    setPosition(marker, from.map((start, axis) => start + (to[axis] - start) * progress));
  } else if (probe) {
    message = `等待出发 · 第 ${format(probe[0].arrival)} 秒`;
  }

  for (const [index, line] of stopLines.entries()) setWaitState(line, index === frame?.index ? wait : "");
  setWaitState(marker, wait);
  setWaitState(status, wait);
  if (status.textContent !== message) status.textContent = message;
}

function setWaitState(element, wait) {
  if (wait && element.dataset.wait !== wait) element.dataset.wait = wait;
  if (!wait && element.dataset.wait) delete element.dataset.wait;
}

function populateTables(report, route) {
  const appendRows = (table, rows) => {
    $(table).replaceChildren(...rows.map(row => {
      const tr = make("tr");
      for (const value of row) {
        const td = make("td");
        td.append(value);
        tr.append(td);
      }
      return tr;
    }));
  };

  appendRows("segment-rows", route.segments.map(segment => [
    `${segment.name} · ${segment.start} → ${segment.end}`,
    segment.travel[0] + "–" + segment.travel[1] + " 秒",
    timeText(segment.offset), timeText(segment.cumulative_offset),
    timeText(segment.sketch), timeText(segment.cumulative_sketch),
  ]));
  appendRows("route-rows", report.routes.map(item => {
    const button = make("button", "link-button", item.road + " · " + item.direction);
    button.type = "button";
    button.addEventListener("click", () => {
      selectRoute(item.id);
      $("route-road").focus();
    });
    const width = item.window?.width ?? 0;
    const diff = manualPreview() && item.delta_width ? "（" + signed(item.delta_width) + "）" : "";
    const window = state.mpc && !item.window ? "本周期无绿波" : windowText(item.window);
    return [button, window, timeText(width) + diff, item.bottlenecks.join("、") || "—"];
  }));
  const describe = (segment, previous) => {
    const current = timeText(segment.start) + " · " + timeText(segment.duration);
    if (!manualPreview() || (segment.start === previous.start && segment.duration === previous.duration)) return current;
    return timeText(previous.start) + " · " + timeText(previous.duration) + " → " + current;
  };
  appendRows("timing-rows", Object.keys(report.intersections).sort().flatMap(node =>
    Object.keys(AXES).map(axis => [
      node, AXES[axis],
      ...report.intersections[node][axis].segments.map((segment, j) =>
        describe(segment, state.active.report.intersections[node][axis].segments[j])),
    ])
  ));
}

function renderAll() {
  const { report } = view();
  if (state.traffic && !state.mpc) state.traffic = createTraffic(report, state.traffic.intervals);
  if (state.mode === "traffic") trafficMap.layout(report.routes);
  renderMetrics();
  renderMap();
  renderEditor();
  renderCorridor();
  updateControls();
}

function mpcEpoch() {
  const { base, decisions } = state.mpc;
  return Math.max(0, Math.min(decisions.length - 1, Math.floor(state.time / base.report.cycle)));
}

function mpcSeekLimit() {
  const end = playbackLimit();
  return end < state.horizon ? Math.max(0, end - 0.1) : end;
}

function syncMpcDisplay() {
  const run = state.mpc;
  if (!run?.decisions.length) return;
  const epoch = mpcEpoch();
  const localCycles = Object.keys(run.base.plan).map(node => run.schedule.cycleIndex(node, state.time));
  const key = [run.decisions.length, epoch, ...localCycles].join(",");
  if (key === run.displayKey) return;
  run.displayKey = key;
  run.display = mpcReport(run.base.scenario, run.base.report, run.schedule, state.time, epoch);
  renderMetrics();
  renderMap();
  renderEditor();
  renderRouteDetails();
  renderMpcStatus();
  setChart();
}

function renderMpcStatus() {
  const status = $("mpc-status");
  const run = state.mpc;
  status.hidden = !run;
  if (!run) return;
  const epoch = mpcEpoch();
  const decision = run.decisions[epoch];
  const reasons = {
    improved: `调整 ${decision?.changed.length ?? 0} 个路口`,
    unchanged: "没有更低代价的候选，沿用上一轮",
    timeout: "求解超时，沿用上一轮",
    error: "求解或复核失败，沿用上一轮",
  };
  const parts = [];
  if (decision) {
    parts.push(`第 ${epoch + 1}/${TRAFFIC_CYCLES} 周期 · 限时候选搜索 · ${reasons[decision.status]}。`);
    parts.push(`预测排队代价 ${format(decision.before.cost)} → ${format(decision.after.cost)} 车·秒。`);
  }
  const next = run.decisions.length + 1;
  if (run.solving) parts.push(`正在计算第 ${next} 周期。`);
  if (run.pending) parts.push(`新发车间隔将在第 ${next + Number(run.solving)} 周期生效。`);
  const message = parts.join(" ");
  if (status.textContent !== message) status.textContent = message;
}

function requestMpcDecision(input, run) {
  return new Promise(resolve => {
    let worker;
    try {
      worker = new Worker(new URL("./mpc-worker.js", import.meta.url), { type: "module" });
    } catch {
      resolve({ status: "error" });
      return;
    }
    let finished = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      worker.terminate();
      run.cancel = null;
      resolve(result);
    };
    const timeout = setTimeout(() => finish({ status: "timeout" }), 1500);
    run.cancel = () => finish({ status: "error" });
    worker.onmessage = event => finish(event.data);
    worker.onerror = () => finish({ status: "error" });
    try {
      worker.postMessage(input);
    } catch {
      finish({ status: "error" });
    }
  });
}

async function extendMpc() {
  const run = state.mpc;
  if (!run || run.solving || run.decisions.length >= TRAFFIC_CYCLES) return;
  const { scenario, plan, report } = run.base;
  const cycles = run.decisions.map(decision => decision.split);
  if (run.pending) {
    run.demand.push({ at: cycles.length * report.cycle, intervals: run.pending });
    run.pending = null;
  }
  const input = { scenario, plan, report, cycles, demand: run.demand };
  run.solving = true;
  renderMpcStatus();
  updateControls();
  const candidate = await requestMpcDecision(input, run);
  if (state.mpc !== run) return;
  const decision = reviewMpc(input, candidate);
  run.decisions.push(decision);
  run.schedule = createSchedule(scenario, plan, [...cycles, decision.split]);
  state.traffic = buildTraffic(report, run.demand, report.cycle * TRAFFIC_CYCLES, run.schedule.nextGreen);
  run.solving = false;
  renderTimeline();
  updateControls();
  if (state.playing) setAnimation(true);
}

function stopMpc() {
  const run = state.mpc;
  state.mpc = null;
  run?.cancel?.();
  if (run && state.preview) $("feedback").hidden = !$("feedback").textContent;
}

function setAnimation(playing) {
  state.playing = playing;
  if (state.frame !== null) cancelAnimationFrame(state.frame);
  state.frame = null;
  $("play").textContent = playing ? "Ⅱ" : "▶";
  $("play").setAttribute("aria-label", playing ? "暂停仿真" : "播放仿真");
  if (!playing) return;
  if (state.mpc && playbackLimit() < state.horizon && state.time >= mpcSeekLimit()) {
    void extendMpc();
    return;
  }
  let last;
  const step = timestamp => {
    if (last !== undefined) {
      const limit = playbackLimit();
      const time = state.time + (timestamp - last) / 1000 * Number($("rate").value);
      state.time = Math.min(state.mpc ? mpcSeekLimit() : limit, time);
      paint();
      if (state.mpc && limit < state.horizon && state.time >= mpcSeekLimit()) {
        state.frame = null;
        void extendMpc();
        return;
      }
      if (time >= limit) {
        setAnimation(false);
        return;
      }
    }
    last = timestamp;
    state.frame = requestAnimationFrame(step);
  };
  state.frame = requestAnimationFrame(step);
}

function clearPlayback() {
  setAnimation(false);
  state.probe = null;
  state.time = 0;
  $("probe-result").textContent = "";
}

function renderMode() {
  const traffic = state.mode === "traffic";
  $("map").dataset.mode = state.mode;
  $("traffic-mode").setAttribute("aria-pressed", String(traffic));
  $("probe-mode").setAttribute("aria-pressed", String(!traffic));
  $("traffic-form").hidden = !traffic;
  $("traffic-counts").hidden = !traffic;
  $("probe-form").hidden = traffic;
  $("probe-legend").hidden = traffic;
  $("map-stop-lines").hidden = traffic;
  $("map-vehicle").hidden = true;
  $("map-traffic").hidden = true;
  $("vehicle-status").textContent = "";
  $("chart").setAttribute("aria-label", traffic
    ? "各路口绿灯时段、绿波到达范围和仿真时刻。可点击时空图调整仿真时间。"
    : "各路口绿灯时段、绿波到达范围和仿真时刻。可点击时空图选择出发时刻。");
}

function selectMode(mode) {
  if (mode === state.mode) return;
  clearPlayback();
  stopMpc();
  state.traffic = null;
  state.mode = mode;
  $("traffic-start").textContent = "开始车流";
  renderMode();
  renderAll();
}

function selectRoute(id) {
  state.route = id;
  if (state.mode === "probe") clearPlayback();
  renderMap();
  renderCorridor();
}

function selectNode(node) {
  if (node === state.node) return;
  state.node = node;
  renderMap();
  renderEditor();
  paint();
  if (!state.busy && !state.preview) feedback("");
}

function feedback(text, error = false) {
  const message = $("feedback");
  message.hidden = !text;
  message.classList.toggle("error", error);
  message.textContent = text;
}

function updateControls() {
  const run = state.mpc;
  $("edit-fields").disabled = state.busy || !state.active || Boolean(run);
  $("edit-form").hidden = Boolean(run);
  $("settings-open").disabled = state.busy || !state.active || Boolean(run);
  $("preview-actions").hidden = !manualPreview() || state.busy;
  $("mpc-edit-note").hidden = !run;
  $("forecast-legend").hidden = !run;
  $("traffic-update").hidden = !run;
  $("traffic-update").disabled = !run || run.decisions.length + Number(run.solving) >= TRAFFIC_CYCLES;
  $("traffic-start").disabled = !state.active || state.busy;
  if (run) $("feedback").hidden = true;
  renderMpcStatus();
  for (const id of ["node-select", "route-fields", "play", "scrubber", "departure", "probe-start",
    "traffic-mode", "probe-mode", "traffic-ew", "traffic-ns", "traffic-controller"]) $(id).disabled = !state.active;
}

function solveInBrowser(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./solve-worker.js", import.meta.url), { type: "module" });
    const finish = (callback, value) => {
      clearTimeout(timeout);
      worker.terminate();
      callback(value);
    };
    const timeout = setTimeout(() => finish(reject, new Error("加载或计算超时，请重试。")), 35000);
    worker.onmessage = event => finish(resolve, event.data);
    worker.onerror = () => finish(reject, new Error("配时模块加载失败，请刷新页面后重试。"));
    worker.postMessage(input);
  });
}

async function requestPreview(scenario, edit, priorityRoute = null) {
  if (state.busy || state.mpc) return;
  state.busy = true;
  if (state.preview) {
    state.preview = null;
    clearPlayback();
    renderAll();
  }
  updateControls();
  feedback(priorityRoute ? "正在优化所选方向的绿波窗口…" : "正在计算全网配时…");
  try {
    const result = await solveInBrowser({ scenario, plan: state.active.plan, reference_scenario: state.active.scenario,
      edit, priority_route: priorityRoute });
    if (!result.plan) {
      feedback(result.message || "未生成配时预览。", true);
      return;
    }
    state.preview = { scenario, plan: result.plan, report: result.report };
    let summary = "";
    if (result.priority) {
      state.route = result.priority.route_id;
      const route = selectedRoute();
      summary = `${route.road} · ${route.direction}的绿波窗口 ${route.previous_width} → ${route.window.width} 秒。`;
      if (result.status !== "optimal") summary += `窗口上限为 ${result.priority.upper_bound} 秒。`;
    }
    clearPlayback();
    renderAll();
    feedback(summary + result.message + " 蓝点标记有变化的路口。");
  } catch (error) {
    feedback(error.message + " 当前方案仍可使用。", true);
  } finally {
    state.busy = false;
    updateControls();
  }
}

function numberInput(labelText, value, minimum, maximum, name) {
  const label = make("label", "", labelText);
  const input = make("input");
  Object.assign(input, { type: "number", min: minimum, max: maximum, step: 1, required: true, value, name });
  label.append(input);
  return label;
}

function openSettings() {
  const route = selectedRoute();
  const { scenario } = view();
  $("settings-context").textContent = route.road + " · " + route.direction + " / 路口 " + state.node;
  $("travel-fields").replaceChildren(...route.segments.map(segment => {
    const edge = segment.start + ">" + segment.end;
    const row = make("div", "settings-row");
    row.append(make("span", "", segment.start + " → " + segment.end));
    for (const [index, title] of ["最短车程（秒）", "最长车程（秒）"].entries()) {
      row.append(numberInput(title, segment.travel[index], 1, 3600, "travel:" + edge + ":" + index));
    }
    return row;
  }));
  $("phase-fields").replaceChildren(...Object.keys(AXES).map(axis => {
    const group = make("fieldset", "settings-phase");
    group.append(make("legend", "", AXES[axis] + "直行"));
    const phase = scenario.nodes[state.node][axis];
    for (const [key, title] of [
      ["yellow", "黄灯（秒）"], ["all_red", "全红（秒）"],
      ["min_green", "最小绿灯"], ["max_green", "最大绿灯"],
    ]) {
      group.append(numberInput(title, phase[key], key === "all_red" ? 0 : 1, scenario.cycle - 1, axis + ":" + key));
    }
    return group;
  }));
  $("settings").showModal();
}

$("node-select").addEventListener("change", event => selectNode(event.target.value));
$("settings-open").addEventListener("click", openSettings);
$("settings-close").addEventListener("click", () => $("settings").close());
$("settings-form").addEventListener("submit", event => {
  event.preventDefault();
  const scenario = structuredClone(view().scenario);
  for (const [key, value] of new FormData(event.currentTarget)) {
    const [group, parameter, index] = key.split(":");
    if (group === "travel") scenario.travel[parameter][Number(index)] = Number(value);
    else scenario.nodes[state.node][group][parameter] = Number(value);
  }
  $("settings").close();
  requestPreview(scenario, null);
});

$("edit-form").addEventListener("submit", event => {
  event.preventDefault();
  requestPreview(state.active.scenario, {
    node: state.node, axis: $("axis").value, signal: $("signal").value, seconds: Number($("seconds").value),
  }, $("priority-route").value);
});
for (const select of ["axis", "signal"]) $(select).addEventListener("change", renderEditBounds);
$("apply").addEventListener("click", () => {
  if (!state.preview) return;
  state.active = state.preview;
  state.preview = null;
  clearPlayback();
  renderAll();
  feedback("新配时已应用，仿真回到第 0 秒。");
});
$("discard").addEventListener("click", () => {
  state.preview = null;
  clearPlayback();
  renderAll();
  feedback("");
});

$("route-axis").addEventListener("change", event => {
  const route = selectedRoute();
  const { routes } = displayReport();
  const currentAxis = routes.filter(item => item.axis === route.axis);
  const nextAxis = routes.filter(item => item.axis === event.target.value);
  selectRoute(nextAxis[currentAxis.findIndex(item => item.id === route.id)].id);
});
$("route-road").addEventListener("change", event => {
  const { direction } = selectedRoute();
  const next = displayReport().routes.find(item => item.road === event.target.value && item.direction === direction);
  selectRoute(next.id);
});
$("route-direction").addEventListener("change", event => selectRoute(event.target.value));
$("traffic-mode").addEventListener("click", () => selectMode("traffic"));
$("probe-mode").addEventListener("click", () => selectMode("probe"));
for (const id of ["red-example", "green-example"]) {
  $(id).addEventListener("click", event => chooseDeparture(Number(event.currentTarget.value)));
}
function seek(time) {
  if (!state.active) return;
  setAnimation(false);
  state.time = Math.max(0, Math.min(time, state.mpc ? mpcSeekLimit() : state.horizon));
  paint();
}
$("scrubber").addEventListener("input", event => seek(Number(event.target.value)));
$("play").addEventListener("click", () => {
  if (state.playing) {
    setAnimation(false);
    return;
  }
  if (state.mode === "traffic" && !state.traffic && !state.mpc) {
    $("traffic-form").requestSubmit();
    return;
  }
  if (state.probe && state.time >= playbackLimit()) state.time = state.probe[0].arrival;
  if (state.time >= state.horizon) state.time = 0;
  paint();
  setAnimation(true);
});
const trafficIntervals = () => ({ ew: $("traffic-ew").valueAsNumber, ns: $("traffic-ns").valueAsNumber });

$("traffic-controller").addEventListener("change", () => {
  clearPlayback();
  stopMpc();
  state.traffic = null;
  $("traffic-start").textContent = "开始车流";
  renderAll();
});

$("traffic-form").addEventListener("submit", event => {
  event.preventDefault();
  if (state.busy) return;
  clearPlayback();
  stopMpc();
  const intervals = trafficIntervals();
  if ($("traffic-controller").value === "mpc") {
    const base = state.active;
    state.traffic = null;
    state.mpc = { base, demand: [{ at: 0, intervals }], decisions: [], pending: null, solving: false,
      schedule: createSchedule(base.scenario, base.plan, []) };
  } else {
    state.traffic = createTraffic(view().report, intervals);
  }
  $("traffic-start").textContent = "重新开始";
  renderAll();
  setAnimation(true);
});
$("traffic-update").addEventListener("click", () => {
  if (!state.mpc || $("traffic-update").disabled || !$("traffic-form").reportValidity()) return;
  state.mpc.pending = trafficIntervals();
  renderMpcStatus();
});
$("probe-form").addEventListener("submit", event => {
  event.preventDefault();
  const report = view().report;
  const route = selectedRoute();
  const departure = Number($("departure").value);
  state.probe = progressionProbe(report, route, departure);
  state.time = departure;
  const stops = state.probe.filter(stop => stop.arrival < stop.pass).map(stop => stop.node);
  const band = route.window;
  const guaranteed = band && mod(departure - band.start, report.cycle) < band.width;
  $("probe-result").textContent = (guaranteed ? "窗口内" : "窗口外") + " · " +
    (stops.length ? "在 " + stops.join("、") + " 等待绿灯" : "按中点车程通过四口");
  renderTimeline();
  setAnimation(true);
});

function start() {
  try {
    state.active = demo();
    buildMap();
    renderMode();
    renderAll();
    new ResizeObserver(() => {
      if (state.mode === "traffic") trafficMap.layout(view().report.routes);
      else layoutVehicle();
      paint();
    }).observe($("map-roads"));
  } catch {
    const error = $("startup-error");
    error.textContent = "无法加载演示路网，请刷新页面后重试。";
    error.hidden = false;
  }
}

start();

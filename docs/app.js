import { mod, progressionProbe, Timeline } from "./chart.js";
import { demo } from "./timing.js";

const $ = id => document.getElementById(id);
const AXES = { ew: "东西", ns: "南北" };
const LIGHTS = { green: "绿灯", yellow: "黄灯", red: "红灯" };
const LAMP_ORDER = ["red", "yellow", "green"];
const GRID_SIZE = 4;
const mapButtons = new Map();
const roadLabels = new Map();
const state = {
  active: null, preview: null, busy: false, route: "ew1-forward", node: "1-1",
  time: 0, horizon: 0, playing: false, frame: null, probe: null,
};
const view = () => state.preview || state.active;
const selectedRoute = () => view().report.routes.find(route => route.id === state.route);
const gridPosition = index => index * 100 / (GRID_SIZE - 1);
const coord = node => node.split("-").map(index => gridPosition(Number(index) - 1));
const format = value => Number.isInteger(value) ? String(value) : value.toFixed(1);
const signed = value => value > 0 ? "+" + value : String(value);
const timeText = value => format(value) + " 秒";
const windowText = band => band ? `${band.start}–${band.end} 秒` : "无";
const chart = new Timeline($("chart"), time => chooseDeparture(time));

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
  const { report } = view();
  paintMetric("metric-width", report.min_width, "秒");
  paintMetric("metric-coverage", report.coverage, "/ " + report.routes.length);
  paintMetric("metric-cycle", report.cycle, "秒");
  const change = report.min_width - state.active.report.min_width;
  $("metric-delta").textContent = state.preview && change ? signed(change) + " 秒" : "";
  $("metric-delta").className = change > 0 ? "positive" : "negative";
  const status = $("plan-status");
  status.classList.toggle("preview", Boolean(state.preview));
  status.replaceChildren(make("i"), document.createTextNode(state.preview ? "方案预览" : "当前方案"));
}

function renderMap() {
  const route = selectedRoute();
  $("route-tag").textContent = route.road + " · " + route.direction;
  const highlight = $("map-highlight");
  highlight.className = route.axis === "ew" ? "horizontal" : "vertical";
  const values = coord(route.nodes[0]);
  highlight.style.setProperty("--position", values[route.axis === "ew" ? 0 : 1] + "%");
  for (const [name, label] of roadLabels) label.classList.toggle("active", name === route.road);
  for (const [node, { button }] of mapButtons) {
    button.setAttribute("aria-pressed", String(state.node === node));
    const phases = view().report.intersections[node];
    const changed = state.preview && Object.values(phases).some(phase => Object.values(phase.delta).some(Boolean));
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
    const phase = view().report.intersections[state.node][axis];
    for (const [key, title] of [["start", "启绿"], ["green", "绿灯时长"], ["red", "红灯时长"]]) {
      const line = make("p");
      const previous = state.active.report.intersections[state.node][axis][key];
      const value = state.preview && previous !== phase[key]
        ? previous + " → " + phase[key] + " 秒" : timeText(phase[key]);
      line.append(make("span", "", title), make("strong", "", value));
      card.append(line);
    }
    return card;
  }));
  renderEditBounds();
}

function renderEditBounds() {
  const axis = $("axis").value;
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

function renderCorridor(resetDeparture = false) {
  const { report } = view();
  const route = selectedRoute();
  $("route").replaceChildren(...report.routes.map(item => {
    const label = item.road + " · " + item.direction;
    const option = make("option", "", label);
    option.value = item.id;
    return option;
  }));
  $("route").value = route.id;
  $("departure").max = report.cycle - 1;
  if (resetDeparture || Number($("departure").value) >= report.cycle) {
    $("departure").value = route.window ? route.window.start : 0;
  }
  const caption = $("wave-caption");
  caption.replaceChildren(make("strong", "", "出发窗口 " + windowText(route.window)));
  if (route.window) {
    let width = route.window.width + " 秒";
    if (state.preview && route.delta_width) width += "（" + signed(route.delta_width) + " 秒）";
    if (route.window.end > report.cycle) width += " · 跨周期";
    caption.append(make("span", "help", width));
  }
  populateTables(report, route);
  renderTimeline();
}

function renderTimeline() {
  const { report } = view();
  const route = selectedRoute();
  const longestTrip = route.segments.reduce((total, segment) => total + segment.travel[1], 0);
  const lastEnvelope = route.arrivals.at(-1)?.latest ?? 0;
  const lastPass = state.probe?.at(-1)?.pass ?? 0;
  state.horizon = Math.ceil(Math.max(report.cycle + longestTrip, lastEnvelope + 1, lastPass + 1) / 10) * 10;
  $("scrubber").max = state.horizon;
  state.time = Math.min(state.time, state.horizon);
  chart.set({ report, route, horizon: state.horizon, probe: state.probe });
  paint();
}

function paint() {
  if (!state.active) return;
  const report = view().report;
  for (const [node, { button, heads }] of mapButtons) {
    const phases = report.intersections[node];
    const labels = [node];
    for (const [axis, name] of Object.entries(AXES)) {
      const phase = phases[axis].segments.find(item => mod(state.time - item.start, report.cycle) < item.duration);
      const value = phase.state;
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
  paintVehicle();
}

function paintVehicle() {
  const marker = $("map-vehicle");
  const probe = state.probe;
  if (!probe || state.time < probe[0].arrival) {
    marker.hidden = true;
    return;
  }
  const next = probe.findIndex(stop => stop.arrival > state.time);
  let [y, x] = coord(probe.at(-1).node);
  if (next > 0) {
    const previous = probe[next - 1];
    const to = probe[next];
    const progress = Math.max(0, (state.time - previous.pass) / (to.arrival - previous.pass));
    const [startY, startX] = coord(previous.node);
    const [endY, endX] = coord(to.node);
    y = startY + (endY - startY) * progress;
    x = startX + (endX - startX) * progress;
  }
  marker.style.top = y + "%";
  marker.style.left = x + "%";
  marker.hidden = false;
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
      $("route").focus();
    });
    const width = item.window?.width ?? 0;
    const diff = state.preview && item.delta_width ? "（" + signed(item.delta_width) + "）" : "";
    return [button, windowText(item.window), timeText(width) + diff, item.bottlenecks.join("、") || "—"];
  }));
  const describe = (segment, previous) => {
    const current = timeText(segment.start) + " · " + timeText(segment.duration);
    if (!state.preview || (segment.start === previous.start && segment.duration === previous.duration)) return current;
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
  renderMetrics();
  renderMap();
  renderEditor();
  renderCorridor(true);
  updateControls();
}

function setAnimation(playing) {
  state.playing = playing;
  if (state.frame !== null) cancelAnimationFrame(state.frame);
  state.frame = null;
  $("play").textContent = playing ? "Ⅱ" : "▶";
  $("play").setAttribute("aria-label", playing ? "暂停灯态" : "播放灯态");
  if (!playing) return;
  let last;
  const step = timestamp => {
    if (last !== undefined) {
      const limit = state.probe ? state.probe.at(-1).pass : state.horizon;
      state.time = Math.min(limit, state.time + (timestamp - last) / 1000 * Number($("rate").value));
      paint();
      if (state.time >= limit) {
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

function selectRoute(id) {
  state.route = id;
  clearPlayback();
  renderMap();
  renderCorridor(true);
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
  $("edit-fields").disabled = state.busy || !state.active;
  $("settings-open").disabled = state.busy || !state.active;
  $("preview-actions").hidden = !state.preview || state.busy;
  for (const id of ["node-select", "route", "play", "scrubber", "probe-start"]) $(id).disabled = !state.active;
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

async function requestPreview(scenario, edit) {
  if (state.busy) return;
  state.busy = true;
  if (state.preview) {
    state.preview = null;
    clearPlayback();
    renderAll();
  }
  updateControls();
  feedback("正在计算全网配时…");
  try {
    const result = await solveInBrowser({ scenario, plan: state.active.plan, reference_scenario: state.active.scenario, edit });
    if (!result.plan) {
      feedback(result.message || "未生成配时预览。", true);
      return;
    }
    state.preview = { scenario, plan: result.plan, report: result.report };
    clearPlayback();
    renderAll();
    feedback(result.message + " 预览中，蓝点标记有变化的路口。");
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
  });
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

$("route").addEventListener("change", event => selectRoute(event.target.value));
$("scrubber").addEventListener("input", event => {
  setAnimation(false);
  state.time = Number(event.target.value);
  paint();
});
$("play").addEventListener("click", () => {
  if (state.playing) {
    setAnimation(false);
    return;
  }
  if (state.probe && state.time >= state.probe.at(-1).pass) state.time = state.probe[0].arrival;
  if (state.time >= state.horizon) state.time = 0;
  paint();
  setAnimation(true);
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
    renderAll();
  } catch {
    const error = $("startup-error");
    error.textContent = "无法加载演示路网，请刷新页面后重试。";
    error.hidden = false;
  }
}

start();

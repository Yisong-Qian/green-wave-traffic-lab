export function mod(value, cycle) {
  return ((value % cycle) + cycle) % cycle;
}

function periodicPass(report, node, axis, ready) {
  const green = report.intersections[node][axis];
  const elapsed = mod(ready - green.start, report.cycle);
  return elapsed < green.green ? ready : ready + report.cycle - elapsed;
}

export function progressionProbe(report, route, departure, earliestPass = [],
  nextGreen = (node, axis, ready) => periodicPass(report, node, axis, ready)) {
  let arrival = departure;
  return route.nodes.map((node, index) => {
    const ready = Math.max(arrival, earliestPass[index] ?? arrival);
    const pass = nextGreen(node, route.axis, ready);
    const stop = { node, arrival, pass };
    if (index < route.segments.length) {
      const [lo, hi] = route.segments[index].travel;
      arrival = pass + (lo + hi) / 2;
    }
    return stop;
  });
}

export class Timeline {
  constructor(canvas, selectTime) {
    this.canvas = canvas;
    this.layer = document.createElement("canvas");
    this.selectTime = selectTime;
    this.data = null;
    this.time = 0;
    canvas.addEventListener("click", event => {
      if (!this.scale || !this.data) return;
      const position = event.clientX - canvas.getBoundingClientRect().left - this.scale.left;
      const fraction = Math.max(0, Math.min(1, position / this.scale.width));
      this.selectTime(Math.floor(fraction * this.data.horizon));
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  set(data) {
    this.data = data;
    if (this.scale) this.drawLayer();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = this.layer.width = Math.round(width * dpr);
    this.canvas.height = this.layer.height = Math.round(height * dpr);
    this.scale = { left: 54, width: Math.max(1, width - 73), height, dpr };
    if (this.data) this.drawLayer();
  }

  x(time) {
    return this.scale.left + this.scale.width * time / this.data.horizon;
  }

  y(index) {
    return 27 + index * ((this.scale.height - 55) / 4);
  }

  drawLayer() {
    const { report, route, horizon, probe, schedule } = this.data;
    const { width, height, left, dpr } = this.scale;
    const ctx = this.layer.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.layer.width / dpr, height);
    ctx.font = "12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = "#e2e9f1";
    ctx.fillStyle = "#4d5d74";
    const right = left + width;
    const slots = Math.max(2, Math.floor(width / 65));
    const step = Math.max(1, Math.ceil(horizon / slots / 5) * 5);
    for (let tick = 0; tick <= horizon; tick += step) {
      const x = this.x(tick);
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x, height - 30);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillText(String(tick), x, height - 17);
    }
    ctx.textAlign = "right";
    ctx.fillText("秒", right + 13, height - 17);

    for (const [index, node] of route.nodes.entries()) {
      const y = this.y(index);
      ctx.fillStyle = "#43566e";
      ctx.fillText(node, left - 10, y);
      ctx.fillStyle = "#edf1f5";
      ctx.fillRect(left, y - 8, width, 16);
      ctx.fillStyle = "#34b98a";
      const windows = schedule?.greenWindows(node, route.axis, 0, horizon) ?? [];
      if (!schedule) {
        const phase = report.intersections[node][route.axis];
        for (let start = phase.start - report.cycle; start < horizon; start += report.cycle) {
          windows.push([start, start + phase.green]);
        }
      }
      for (const [start, end] of windows) {
        const from = Math.max(0, start);
        const to = Math.min(horizon, end);
        if (to > from) ctx.fillRect(this.x(from), y - 8, this.x(to) - this.x(from), 16);
      }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, width, height - 30);
    ctx.clip();
    if (route.window) {
      if (!schedule && route.window.end > report.cycle) this.drawBand(ctx, -report.cycle);
      this.drawBand(ctx, 0);
    }
    if (probe) this.drawProbe(ctx, probe);
    ctx.restore();
    this.draw(this.time);
  }

  drawBand(ctx, shift) {
    const { arrivals } = this.data.route;
    ctx.beginPath();
    for (const [index, event] of arrivals.entries()) {
      ctx.lineTo(this.x(event.earliest + shift), this.y(index));
    }
    for (let index = arrivals.length - 1; index >= 0; index--) {
      ctx.lineTo(this.x(arrivals[index].latest + shift), this.y(index));
    }
    ctx.closePath();
    ctx.fillStyle = "#40bc9240";
    ctx.fill();
    ctx.strokeStyle = "#237d63";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  drawProbe(ctx, probe) {
    ctx.beginPath();
    for (const [index, stop] of probe.entries()) {
      ctx.lineTo(this.x(stop.arrival), this.y(index));
      ctx.lineTo(this.x(stop.pass), this.y(index));
    }
    ctx.strokeStyle = "#2549be";
    ctx.lineWidth = 2;
    ctx.stroke();
    for (const [index, stop] of probe.entries()) {
      ctx.beginPath();
      ctx.arc(this.x(stop.pass), this.y(index), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = "#2549be";
      ctx.fill();
    }
  }

  draw(time) {
    this.time = time;
    if (!this.data || !this.scale) return;
    const { dpr, height, left, width } = this.scale;
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.layer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.data.schedule) {
      const x = this.x(time);
      ctx.fillStyle = "#d9e3f36b";
      ctx.fillRect(x, 10, left + width - x, height - 40);
    }
    ctx.strokeStyle = "#344765";
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(this.x(time), 10);
    ctx.lineTo(this.x(time), height - 28);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

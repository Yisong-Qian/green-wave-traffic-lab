import { trafficAt } from "./traffic.js";
import { signalAt } from "./vehicle.js";

export function setPosition(element, [x, y]) {
  element.style.left = x + "px";
  element.style.top = y + "px";
}

export function routeLayout(route, junctions, carLength) {
  const buttons = route.nodes.map(node => junctions.get(node).button);
  const first = buttons[0];
  const last = buttons.at(-1);
  const dx = Math.sign(last.offsetLeft - first.offsetLeft);
  const dy = Math.sign(last.offsetTop - first.offsetTop);
  const heading = Math.atan2(dy, dx) + "rad";
  const stops = buttons.map(button => {
    const x = button.offsetLeft - dy * 7;
    const y = button.offsetTop + dx * 7;
    const edge = (dx ? button.offsetWidth : button.offsetHeight) / 2 + 1;
    const setback = edge + carLength / 2 + 1;
    return {
      line: [x - dx * edge, y - dy * edge],
      approach: [x - dx * setback, y - dy * setback],
      center: [x, y],
      exit: [x + dx * setback, y + dy * setback],
    };
  });
  return { dx, dy, heading, stops };
}

function between(from, to, progress) {
  return from.map((value, axis) => value + (to[axis] - value) * progress);
}

export class TrafficMap {
  constructor(layer, roads, junctions) {
    this.layer = layer;
    this.roads = roads;
    this.junctions = junctions;
    this.routes = new Map();
    this.cars = [];
  }

  layout(routes) {
    const length = parseFloat(getComputedStyle(this.roads).getPropertyValue("--traffic-car-length"));
    this.spacing = length + 3;
    for (const route of routes) {
      const { dx, dy, heading, stops } = routeLayout(route, this.junctions, length);
      let layout = this.routes.get(route.id);
      if (!layout) {
        const approaches = route.nodes.map(node => {
          const line = document.createElement("span");
          line.className = "stop-line traffic-stop";
          line.dataset.route = route.id;
          line.dataset.node = node;
          line.style.setProperty("--heading", heading);
          const badge = document.createElement("span");
          badge.className = "traffic-queue";
          line.hidden = badge.hidden = true;
          this.layer.append(line, badge);
          return { line, badge };
        });
        layout = { approaches };
        this.routes.set(route.id, layout);
      }
      const space = stops.map(({ approach }, index) => {
        if (!index) return 0;
        const [x, y] = stops[index - 1].exit;
        return Math.max(0, dx * (approach[0] - x) + dy * (approach[1] - y));
      });
      Object.assign(layout, { dx, dy, heading, stops, space });
      for (const [index, { line, badge }] of layout.approaches.entries()) {
        const [x, y] = stops[index].line;
        setPosition(line, [x, y]);
        setPosition(badge, [x - 8 * dx - 11 * dy, y - 8 * dy + 11 * dx]);
      }
    }
  }

  draw(traffic, time, report, selected, lookup = (node, axis, at) => signalAt(report.intersections[node][axis], at, report.cycle)) {
    this.layer.hidden = !traffic;
    if (!traffic) return { waiting: 0, exited: 0, totalWait: 0 };

    const { flows, waiting, exited, totalWait } = trafficAt(traffic, time);
    let used = 0;
    for (const { route, queues, moving } of flows) {
      const { dx, dy, heading, stops, approaches, space } = this.routes.get(route.id);
      const { axis, nodes, id } = route;
      const placeCar = (point, isWaiting) => {
        let car = this.cars[used];
        if (!car) {
          car = document.createElement("span");
          car.className = "vehicle traffic-vehicle";
          car.append(document.createElement("span"));
          this.layer.append(car);
          this.cars.push(car);
        }
        used++;
        car.hidden = false;
        car.dataset.axis = axis;
        car.classList.toggle("on-selected-route", id === selected);
        car.toggleAttribute("data-wait", isWaiting);
        car.style.setProperty("--heading", heading);
        setPosition(car, point);
      };

      const clearance = nodes.map(() => 0);
      const crossing = nodes.map(() => false);
      for (const frame of moving) {
        if (frame.kind !== "crossing") continue;
        const { index, progress } = frame;
        const { approach, center, exit } = stops[index];
        const point = between(approach, stops[index + 1] ? center : exit, progress);
        clearance[index] = Math.max(0, this.spacing - Math.hypot(point[0] - approach[0], point[1] - approach[1]));
        crossing[index] = true;
        placeCar(point, false);
      }

      const tails = [];
      const placeBeforeStop = (index, distance, isWaiting) => {
        const [x, y] = stops[index].approach;
        placeCar([x - distance * dx, y - distance * dy], isWaiting);
      };

      for (const [index, count] of queues.entries()) {
        const { line, badge } = approaches[index];
        const node = nodes[index];
        const gap = clearance[index];
        const visible = Math.min(count, Math.max(0, 1 + Math.floor((space[index] - gap) / this.spacing)));
        for (let position = 0; position < visible; position++) {
          placeBeforeStop(index, gap + position * this.spacing, true);
        }
        tails[index] = gap + count * this.spacing;
        const signal = count || crossing[index] ? lookup(node, axis, time) : "";
        line.hidden = !signal && id !== selected;
        badge.hidden = count <= 1 && count <= visible;
        if (line.dataset.signal !== signal) {
          line.dataset.signal = signal;
          badge.dataset.signal = signal;
        }
        const total = String(count);
        if (line.dataset.waiting !== total) {
          line.dataset.waiting = total;
          badge.textContent = total;
        }
      }

      for (const { index, kind, progress } of moving) {
        if (kind !== "travel") continue;
        const to = index + 1;
        const distance = Math.max((1 - progress) * space[to], tails[to]);
        if (distance > space[to]) continue;
        placeBeforeStop(to, distance, false);
        tails[to] = distance + this.spacing;
      }
    }
    for (let i = used; i < this.cars.length; i++) this.cars[i].hidden = true;
    return { waiting, exited, totalWait };
  }
}

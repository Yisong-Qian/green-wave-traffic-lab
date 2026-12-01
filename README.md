# 绿波调度台网页版

[打开在线仿真](https://yisong-qian.github.io/green-wave-traffic-lab/) · [使用与功能说明](https://yisong-qian.github.io/green-wave-traffic-lab/#guide)

4×4 信号配时仿真。全网车流默认使用 MPC，每轮在 Web Worker 中预测未来两个周期，并用限时候选搜索选择代价更低的绿灯分配。固定配时和单车回放可用于对照。手动配时预览使用浏览器整数求解器并复核相位和绿波。发车间隔、车程和配时参数留在浏览器内。刷新网页重新加载演示路网。

```sh
npm ci
npm test
npm run build:pages
```

GitHub Pages 从 `main` 分支的 `docs/` 发布。修改源码后，运行 `npm run build:pages` 重新生成 `docs/`，再把源码和构建结果一并提交。运行 `npm run build` 也可以生成通用静态发布目录 `dist/`。

演示周期为 2 分钟（120 秒），默认两方向的绿灯各 56 秒，每次换向包含 3 秒黄灯和 1 秒全红。每段车程设为 29–31 秒，16 个直行方向的初始绿波窗口均为 21 秒。可将 1-1 的东西绿灯设为 61 秒，预览同口南北绿灯和全网配时的变化。

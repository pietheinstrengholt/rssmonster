import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { takeLocalInferenceMetrics } from './queue/localInferencePriorityGate.js';

export const startResourceMonitor = (logger = console) => {
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let previousLoop = performance.eventLoopUtilization();
  let previousCpu = process.cpuUsage();
  let previousTime = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const loop = performance.eventLoopUtilization();
    const cpu = process.cpuUsage();
    const elapsedMs = now - previousTime;
    const { rss, heapUsed, external } = process.memoryUsage();
    logger.log('[INFERENCE] resources', {
      elapsedMs: Math.round(elapsedMs),
      rss, heapUsed, external,
      cpuCores: (cpu.user + cpu.system - previousCpu.user - previousCpu.system) / (elapsedMs * 1000),
      loopUtilization: performance.eventLoopUtilization(loop, previousLoop).utilization,
      loopDelayP95Ms: delay.percentile(95) / 1e6,
      loopDelayMaxMs: delay.max / 1e6,
      local: takeLocalInferenceMetrics()
    });
    delay.reset();
    previousTime = now;
    previousCpu = cpu;
    previousLoop = loop;
  }, 60_000);
  timer.unref();
  return () => {
    clearInterval(timer);
    delay.disable();
  };
};

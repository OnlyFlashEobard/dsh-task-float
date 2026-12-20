# Overlay background-overhead benchmark

`benchmark.mjs` isolates the native helper and a small Node publisher standing
in for the Host. It intentionally does not measure DSH's own Host/renderer CPU:
that CPU is dominated by unrelated conversation work and is not the incremental
cost of this plugin.

## Method

- Measured window: 60,000 ms after helper readiness/warm-up, on Windows 11 x64,
  AMD Ryzen 7 7800X3D, 16 logical processors, nominal clock 4,192 MHz.
- **Before** helper: `TaskFloatOverlay.before.exe`, the previous timing logic
  (100 ms timer, 250 ms state polling, 10 fps repaint whenever the primary was
  running). **After** helper: current `native/TaskFloatOverlay.exe`.
- The harness started with an initial state file and a running or completed
  primary task:
  - `running`: checklist progress 57%, steady tool phase; the simulated Host
    updates `elapsedText` once per second.
  - `completed`: unchanged completed card, no state changes.
- Before publisher: rewrote the whole state file and `updatedAt` every 500 ms
  for both modes (the old unconditional Host heartbeat).
- After publisher: one 1000 ms tick that builds the payload and writes only if
  the content excluding `updatedAt` changed (running: about 1 Hz; completed:
  zero further writes).
- **Writes** count successful state-file publishes (one temp write + rename, or
  the direct-write fallback when Windows briefly denies rename while the helper
  has the file open).
- **CPU** is helper `QueryProcessCycleTime` delta divided by the 4192 MHz
  nominal clock, so it is an estimate in CPU-milliseconds. The ordinary
  `Get-Process.TotalProcessorTime` counter on this VM has 15.625 ms granularity
  and read 0 ms for the lightly loaded helpers; cycles are used because they
  resolve differences below one scheduler tick. `harnessCpuMs` is the Node
  publisher's own `process.cpuUsage()` delta in milliseconds.
- `stateFileWrites` includes the initial write (and the after publisher's
  equivalent initial write). The real Host may do one extra initial publish
  when opening the window; steady-state behavior is the measured part.

## Results (60 s each)

| State | Variant | Helper CPU (cycles est.) | Helper CPU, one core | Harness CPU | Writes | State bytes written |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| running, checklist, elapsed 1/s | before | 799.7 ms | 1.333% | 265 ms | 119 | 94,843 |
| running, checklist, elapsed 1/s | after | 142.6 ms | 0.238% | 63 ms | 60 | 47,820 |
| completed, static | before | 375.2 ms | 0.625% | 220 ms | 118 | 94,754 |
| completed, static | after | 51.4 ms | 0.086% | 47 ms | 1 | 803 |

Derived deltas:

- running: helper CPU -82.2%, combined helper+harness CPU -80.7%, writes -49.6%.
- completed: helper CPU -86.3%, combined helper+harness CPU -83.5%, writes -99.2%.

Raw results are in `results/bench-{before,after}-{running,completed}.json`.
The previous executable is kept as `TaskFloatOverlay.before.exe` so the
comparison is reproducible:

```powershell
$node = $env:DSH_NODE_EXECUTABLE  # or any Node >= 22
node test/performance/benchmark.mjs --variant before --mode running --out results/bench-before-running.json
node test/performance/benchmark.mjs --variant after --mode completed --out results/bench-after-completed.json
```

The benchmark opens a real topmost overlay window for the duration of the run.

/**
 * Isolated 60-second overlay overhead benchmark.
 *
 * Measures the helper process CPU time and the number of state-file publishes
 * made by a small harness standing in for the Host publisher. The real DSH
 * Host does much more work, so its total process CPU is not a meaningful
 * measure of this plugin's incremental cost.
 *
 * Usage:
 *   node benchmark.mjs --variant before --mode running --out before-running.json
 *   node benchmark.mjs --variant after  --mode completed --out after-completed.json
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function arg(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const variant = arg('--variant', 'before');
const mode = arg('--mode', 'running');
const durationMs = Number(arg('--duration', '60000'));
const outPath = arg('--out');
const helperOverride = arg('--helper');
const processorCount = os.cpus().length;

if (!['before', 'after'].includes(variant)) throw new Error(`Unknown variant: ${variant}`);
if (!['running', 'completed'].includes(mode)) throw new Error(`Unknown mode: ${mode}`);
if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error('Invalid duration');

const helperPath = helperOverride
  ? path.resolve(helperOverride)
  : (variant === 'before'
    ? path.join(HERE, 'TaskFloatOverlay.before.exe')
    : path.resolve(HERE, '..', '..', 'native', 'TaskFloatOverlay.exe'));
if (!fs.existsSync(helperPath)) throw new Error(`Helper not found: ${helperPath}`);

const tempDir = fs.mkdtempSync(path.join(HERE, '.tmp-'));
const statePath = path.join(tempDir, 'state.json');
const tmpPath = `${statePath}.tmp`;

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const labels = {
  appTitle: '任务悬浮窗',
  emptyTitle: '暂无跟踪中的任务',
  emptyHint: '在 DSH 里开始一个任务后，这里会自动显示进度。',
  waitingTitle: '正在等待 DSH…',
  waitingHint: 'DSH 退出后，悬浮窗会自动关闭。',
  footerHint: '拖动移动 · 双击折叠 · × 关闭',
};

function makePayload(startedAt, now) {
  const running = mode === 'running';
  return {
    schema: 1,
    updatedAt: now,
    lang: 'zh',
    runningCount: running ? 1 : 0,
    labels,
    primary: {
      id: 'benchmark-session',
      title: running ? '性能基准：持续运行的任务' : '性能基准：已完成并静止的任务',
      state: running ? 'running' : 'completed',
      statusLabel: running ? '运行中' : '已完成',
      phaseText: running ? '正在执行工具 · bash' : '本轮已完成',
      metaLeft: running ? '已完成 4 / 7' : '已完成 7 / 7',
      metaRight: running ? '第 14 步 · 57%' : '第 14 步 · 100%',
      percent: running ? 57 : 100,
      elapsedText: running ? formatDuration(now - startedAt) : '用时 01:23',
      preview: '正在检查悬浮窗后台开销，完成后会汇报结果。',
      turn: 3,
      step: 14,
      toolCalls: 27,
      toolDone: running ? 26 : 27,
      todoTotal: 7,
      todoDone: running ? 4 : 7,
    },
  };
}

function writeState(payload) {
  const text = JSON.stringify(payload);
  try {
    fs.writeFileSync(tmpPath, text, 'utf8');
    fs.renameSync(tmpPath, statePath);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
    fs.writeFileSync(statePath, text, 'utf8');
    fs.rmSync(tmpPath, { force: true });
  }
  return Buffer.byteLength(text);
}

function readCpuMs(pid) {
  const script = `$p=Get-Process -Id ${pid} -ErrorAction Stop; [Console]::Out.Write($p.TotalProcessorTime.TotalMilliseconds)`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const value = Number(out.trim());
  if (!Number.isFinite(value)) throw new Error(`Could not read CPU for pid ${pid}: ${out}`);
  return value;
}

function readMemoryMb(pid) {
  const script = `$p=Get-Process -Id ${pid} -ErrorAction Stop; [Console]::Out.Write($p.WorkingSet64)`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const value = Number(out.trim());
  return Number.isFinite(value) ? value / 1024 / 1024 : null;
}

const cycleReader = [
  'Add-Type -TypeDefinition @\"',
  'using System; using System.Runtime.InteropServices;',
  'public static class PC {',
  '  [DllImport(\"kernel32.dll\", SetLastError=true)] public static extern IntPtr OpenProcess(uint a, bool i, uint pid);',
  '  [DllImport(\"kernel32.dll\", SetLastError=true)] public static extern bool QueryProcessCycleTime(IntPtr h, out ulong cycles);',
  '  [DllImport(\"kernel32.dll\")] public static extern bool CloseHandle(IntPtr h);',
  '  public static ulong Read(uint pid) {',
  '    IntPtr h = OpenProcess(0x1000, false, pid);',
  '    if (h == IntPtr.Zero) throw new Exception(\"OpenProcess failed\");',
  '    ulong c; bool ok = QueryProcessCycleTime(h, out c); CloseHandle(h);',
  '    if (!ok) throw new Exception(\"QueryProcessCycleTime failed\");',
  '    return c;',
  '  }',
  '}',
  '\"@',
  '$h=[PC]::OpenProcess(0x1000,$false,__PID__); [UInt64]$c=0; $ok=[PC]::QueryProcessCycleTime($h,[ref]$c); [void][PC]::CloseHandle($h); if(-not $ok){ throw \"QueryProcessCycleTime failed\" }; [Console]::Out.Write($c)',
].join('\n');

function readCpuCycles(pid) {
  const script = cycleReader.replace('__PID__', String(pid));
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const value = Number(out.trim());
  if (!Number.isFinite(value)) throw new Error(`Could not read CPU cycles for pid ${pid}: ${out}`);
  return value;
}

function readClockMhz() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0').'~MHz'"], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const value = Number(out.trim());
  return Number.isFinite(value) ? value : null;
}

const startedAt = Date.now();
const basePayload = makePayload(startedAt, startedAt);
let bytes = writeState(basePayload);
let writes = 1;

const helperArgs = [statePath];
if (variant === 'after') {
  helperArgs.push('--host-pid', String(process.pid));
}

const child = spawn(helperPath, helperArgs, {
  windowsHide: true,
  stdio: ['ignore', variant === 'after' ? 'pipe' : 'ignore', 'ignore'],
});
let exited = null;
let readySeen = variant === 'before';
let controlError = null;
let stdoutBuffer = '';
child.stdout?.setEncoding?.('utf8');
child.stdout?.on('data', chunk => {
  stdoutBuffer += String(chunk);
  let newline;
  while ((newline = stdoutBuffer.indexOf('\n')) >= 0) {
    const line = stdoutBuffer.slice(0, newline).trim();
    stdoutBuffer = stdoutBuffer.slice(newline + 1);
    if (!line) continue;
    try {
      const message = JSON.parse(line);
      if (message.type === 'ready') readySeen = true;
      if (message.type === 'error' || message.type === 'crashed') controlError = message.message || 'helper error';
    } catch {
      // Ignore unrelated output.
    }
  }
});
child.on('exit', code => { exited = code; });
child.on('error', error => { console.error('HELPER_ERROR', error); process.exitCode = 1; });

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitUntilReady() {
  if (variant === 'before') {
    await sleep(1500);
    return;
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (readySeen) return;
    if (controlError !== null) throw new Error(`Helper error: ${controlError}`);
    if (exited !== null) throw new Error(`Helper exited before ready: ${exited}`);
    await sleep(40);
  }
  throw new Error('Helper did not become ready');
}

let writeTimer = null;
let adaptiveCore = null;
let harnessCpuStart = null;
let harnessCpuEnd = null;
let helperCpuStart = null;
let helperCpuEnd = null;
let helperCyclesStart = null;
let helperCyclesEnd = null;
let helperMemoryStart = null;
let helperMemoryEnd = null;
let measuredWallMs = 0;
let sampleCount = 1;
let firstMeasurementWall = null;
let lastMeasurementWall = null;

function publish(now, countSample) {
  const payload = makePayload(startedAt, now);
  if (variant === 'after') {
    // Mirrors the new Host: ignore updatedAt when deciding whether to write.
    const core = JSON.stringify({ ...payload, updatedAt: 0 });
    if (core === adaptiveCore) return;
    adaptiveCore = core;
  }
  bytes += writeState(payload);
  writes += 1;
  if (countSample) sampleCount += 1;
}

try {
  await waitUntilReady();
  if (exited !== null) throw new Error(`Helper exited before measurement: ${exited}`);
  adaptiveCore = JSON.stringify({ ...basePayload, updatedAt: 0 });
  await sleep(250);
  helperCpuStart = readCpuMs(child.pid);
  helperCyclesStart = readCpuCycles(child.pid);
  helperMemoryStart = readMemoryMb(child.pid);
  harnessCpuStart = process.cpuUsage();
  const measureStart = Date.now();
  firstMeasurementWall = measureStart;

  if (variant === 'before') {
    writeTimer = setInterval(() => {
      const now = Date.now();
      publish(now, false);
    }, 500);
  } else {
    writeTimer = setInterval(() => {
      const now = Date.now();
      publish(now, false);
    }, 1000);
  }

  await sleep(durationMs);
  measuredWallMs = Date.now() - measureStart;
  lastMeasurementWall = Date.now();
  helperCpuEnd = readCpuMs(child.pid);
  helperCyclesEnd = readCpuCycles(child.pid);
  helperMemoryEnd = readMemoryMb(child.pid);
  harnessCpuEnd = process.cpuUsage(harnessCpuStart);
} finally {
  if (writeTimer !== null) clearInterval(writeTimer);
  if (child.exitCode === null) {
    child.kill();
    await sleep(300);
  }
}

const helperCpuMs = helperCpuEnd - helperCpuStart;
const nominalClockMhz = readClockMhz();
const helperCpuCycles = helperCyclesEnd - helperCyclesStart;
const helperCyclesEstimatedMs = nominalClockMhz ? helperCpuCycles / (nominalClockMhz * 1000) : null;
const harnessCpuMs = (harnessCpuEnd.user + harnessCpuEnd.system) / 1000;
const result = {
  variant,
  mode,
  helperPid: child.pid,
  measuredWallMs,
  requestedDurationMs: durationMs,
  processorCount,
  helperCpuMs,
  helperCpuStartRawMs: helperCpuStart,
  helperCpuEndRawMs: helperCpuEnd,
  helperCpuCycles,
  helperCyclesEstimatedMs,
  nominalClockMhz,
  helperCpuPercentOfOneCore: helperCpuMs / measuredWallMs * 100,
  helperCpuPercentOfMachine: helperCpuMs / measuredWallMs * 100 / processorCount,
  harnessCpuMs,
  harnessCpuPercentOfOneCore: harnessCpuMs / measuredWallMs * 100,
  combinedCpuMs: helperCpuMs + harnessCpuMs,
  combinedCpuPercentOfOneCore: (helperCpuMs + harnessCpuMs) / measuredWallMs * 100,
  stateFileWrites: writes,
  bytesWritten: bytes,
  stateFileSizeBytes: fs.statSync(statePath).size,
  helperMemoryStartMb: helperMemoryStart,
  helperMemoryEndMb: helperMemoryEnd,
  helperExitedDuringMeasurement: exited !== null,
};

fs.rmSync(tempDir, { recursive: true, force: true });
const output = JSON.stringify(result, null, 2);
console.log(output);
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(path.resolve(outPath), `${output}\n`, 'utf8');
}

'use strict';
// Local hardware detection and local-model recommendations. Read-only probes.
// Never downloads anything.
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');

function commandPath(cmd) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  try { const out = execFileSync(probe, [cmd], { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/)[0].trim(); return out || null; } catch { return null; }
}

function detectGpu() {
  // NVIDIA via nvidia-smi (works on Windows and Linux when drivers are present).
  const smi = commandPath('nvidia-smi');
  if (smi) {
    try {
      const out = execFileSync(smi, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      const gpus = out.split(/\r?\n/).map((l) => { const [name, mb] = l.split(',').map((x) => x.trim()); return name ? { name, vramMb: Number(mb) || null, backend: 'cuda' } : null; }).filter(Boolean);
      if (gpus.length) return { gpus, detection: 'nvidia-smi' };
    } catch { /* fall through */ }
  }
  // Apple Silicon unified memory.
  if (process.platform === 'darwin' && process.arch === 'arm64') return { gpus: [{ name: 'Apple Silicon (unified memory)', vramMb: null, backend: 'metal', unified: true }], detection: 'platform' };
  return { gpus: [], detection: 'none' };
}

function installedEngines() {
  const out = [];
  const found = (name, bin) => { const p = commandPath(bin); if (p) out.push({ name, path: p }); };
  found('ollama', process.platform === 'win32' ? 'ollama.exe' : 'ollama');
  found('llama.cpp (llama-server)', process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
  found('LM Studio (lms)', process.platform === 'win32' ? 'lms.exe' : 'lms');
  found('vLLM (vllm)', 'vllm');
  return out;
}

function diskFree(dir) {
  try { const s = fs.statfsSync(dir); return { freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) }; } catch { return null; }
}

function detectHardware({ dataDir } = {}) {
  const cpus = os.cpus() || [];
  const totalRamMb = Math.round(os.totalmem() / 1048576);
  const freeRamMb = Math.round(os.freemem() / 1048576);
  const { gpus, detection } = detectGpu();
  const vramMb = gpus.reduce((a, g) => a + (g.vramMb || 0), 0) || null;
  return {
    platform: process.platform, arch: process.arch, cpuModel: cpus.length ? cpus[0].model : 'unknown', cpuCount: cpus.length,
    totalRamMb, freeRamMb, gpus, gpuDetection: detection,
    gpuBackends: gpus.length ? [...new Set(gpus.map((g) => g.backend))] : ['cpu'],
    disk: diskFree(dataDir || os.tmpdir()),
    engines: installedEngines(), detectedAt: Date.now()
  };
}

// Budget VRAM (GB) or RAM (GB) -> recommendation. Weights + KV cache estimate
// at ~1.2 bytes per parameter for 4-bit quantisation.
function recommend(hw) {
  const recs = [];
  const unified = hw.gpus.some((g) => g.unified);
  const vramGb = hw.gpus.reduce((a, g) => a + (g.vramMb || 0), 0) / 1024 || (unified ? hw.totalRamMb / 1024 * 0.65 : 0);
  const ramGb = hw.totalRamMb / 1024;
  const fits = (vramGb >= 16) ? '70b / 32b q4_k_m' : (vramGb >= 10) ? '14b q4_k_m' : (vramGb >= 7) ? '8b q4_k_m' : (vramGb >= 4) ? '7b q4_k_m or 8b q3_k_m' : null;
  if (fits) recs.push({ target: 'gpu', backend: hw.gpus[0] ? hw.gpus[0].backend : 'metal', vramGb: Math.round(vramGb * 10) / 10, suggested: fits, note: 'Quality tier depends on the model family; check the model card.' });
  const cpuFit = ramGb >= 32 ? '14b q4_k_m' : ramGb >= 16 ? '8b q4_k_m' : ramGb >= 8 ? '3b-4b q4_k_m' : '1b-2b q4_k_m';
  recs.push({ target: 'cpu', suggested: cpuFit, note: 'CPU-only inference is slower; expect a few tokens per second.' });
  return recs;
}

module.exports = { detectHardware, recommend, detectGpu, installedEngines };

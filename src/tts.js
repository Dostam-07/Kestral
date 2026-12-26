'use strict';
// Cross-platform local text-to-speech (TTS) adapter with multilingual support
// for English, Hindi (Devanagari), and Hinglish (Roman).
// Uses OS-native speech synthesis (Windows WinRT OneCore + System.Speech fallback,
// macOS say, Linux espeak-ng/espeak/spd-say) with UTF-8 text passed strictly via
// stdin so untrusted text can never execute shell commands.
const { spawn } = require('child_process');
const { findBin } = require('./platform');
const { detectLanguage, transliterateHinglishToDevanagari } = require('./i18n');

function sanitizeSpeechText(text, maxChars = 4000) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' code block omitted ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\u2013\u2014]+/g, ', ')
    .replace(/["“”‘’]/g, '')
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/\s+,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

function clampRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return 1.0;
  return Math.max(0.5, Math.min(2.0, n));
}

// Pick the best installed voice for the target language, preferring feminine voice by default:
//   hi       -> hi-IN (female) -> hi* (female) -> en-IN (female) -> en* (female) -> any match
//   hinglish -> hi-IN (female) -> hi* (female) -> en-IN (female) -> en* (female) -> any match
//   en       -> en-IN (female) -> en-US/en-GB (female) -> en* (female) -> any match
function selectBestVoice(voices, targetLang = 'en', preferredName = '', { preferGender = 'female' } = {}) {
  const list = Array.isArray(voices) ? voices.filter(Boolean) : [];
  if (!list.length) return null;
  const pref = String(preferredName || '').trim().toLowerCase();
  if (pref) {
    const exact = list.find((v) => String(v.name || v).toLowerCase() === pref);
    if (exact) return typeof exact === 'string' ? { name: exact, lang: '' } : exact;
    const partial = list.find((v) => String(v.name || v).toLowerCase().includes(pref));
    if (partial) return typeof partial === 'string' ? { name: partial, lang: '' } : partial;
  }
  const norm = list.map((v) => typeof v === 'string' ? { name: v, lang: '', gender: '' } : v);
  const wantG = String(preferGender || 'female').toLowerCase();
  const isFemale = (v) => String(v.gender || '').toLowerCase().startsWith('f') || /\b(heera|zira|kalpana|swara|aria|jenny|samantha|karen|veena|lekha|tessa|moira)\b/i.test(String(v.name || ''));
  const byLang = (re) => {
    const matches = norm.filter((v) => re.test(String(v.lang || '')));
    if (!matches.length) return null;
    if (wantG === 'female') return matches.find(isFemale) || matches[0];
    if (wantG === 'male') return matches.find((v) => !isFemale(v)) || matches[0];
    return matches[0];
  };
  if (targetLang === 'hi' || targetLang === 'hinglish') {
    return byLang(/^hi[-_]in$/i) || byLang(/^hi/i) || byLang(/^en[-_]in$/i) || byLang(/^en/i) || norm.find(isFemale) || norm[0];
  }
  return byLang(/^en[-_]in$/i) || byLang(/^en[-_](?:us|gb)$/i) || byLang(/^en/i) || norm.find(isFemale) || norm[0];
}

// Prepare text for speech synthesis:
// - Hinglish spoken by a Hindi (hi-IN) voice is transliterated to Devanagari
//   when enabled, because Hindi voices pronounce Devanagari better than Roman.
// - Hinglish spoken by an Indian English (en-IN) or English voice stays in
//   Roman script because English-only voices cannot pronounce Devanagari.
function prepareTextForVoice(rawText, { lang = 'auto', voiceLang = '', transliterateHinglish = true } = {}) {
  const clean = sanitizeSpeechText(rawText);
  if (!clean) return { text: '', lang: 'en', transliterated: false };
  const detected = !lang || lang === 'auto' ? detectLanguage(clean).lang : lang;
  const isHindiVoice = /^hi/i.test(String(voiceLang || ''));
  if (detected === 'hinglish' && transliterateHinglish && isHindiVoice) {
    return { text: transliterateHinglishToDevanagari(clean), lang: detected, transliterated: true };
  }
  return { text: clean, lang: detected, transliterated: false };
}

function buildWinRtSpeakScript(sapiRate, outWavEnv) {
  return [
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '$t = [Console]::In.ReadToEnd()',
    'if (-not $t -or -not $t.Trim()) { exit 0 }',
    '$usedWinRt = $false',
    'try {',
    '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '  [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime] | Out-Null',
    '  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*" })[0]',
    '  function AwaitOp($op, $type) { $m = $asTask.MakeGenericMethod($type); $task = $m.Invoke($null, @($op)); $task.Wait(-1) | Out-Null; return $task.Result }',
    '  $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
    '  $want = $env:TTS_VOICE',
    '  $wantLang = $env:TTS_LANG',
    '  $voices = @([Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices)',
    '  $pick = $null',
    '  if ($want) { $pick = $voices | Where-Object { $_.DisplayName -eq $want -or $_.DisplayName -like "*$want*" } | Select-Object -First 1 }',
    '  if (-not $pick -and ($wantLang -eq "hi" -or $wantLang -eq "hinglish")) { $pick = $voices | Where-Object { $_.Language -like "hi*" -and $_.Gender -eq "Female" } | Select-Object -First 1 }',
    '  if (-not $pick -and ($wantLang -eq "hi" -or $wantLang -eq "hinglish")) { $pick = $voices | Where-Object { $_.Language -like "hi*" } | Select-Object -First 1 }',
    '  if (-not $pick) { $pick = $voices | Where-Object { $_.Language -eq "en-IN" -and $_.Gender -eq "Female" } | Select-Object -First 1 }',
    '  if (-not $pick) { $pick = $voices | Where-Object { $_.Language -eq "en-IN" } | Select-Object -First 1 }',
    '  if (-not $pick) { $pick = $voices | Where-Object { $_.Gender -eq "Female" } | Select-Object -First 1 }',
    '  if ($pick) { $synth.Voice = $pick }',
    '  $rateVal = [double]$env:TTS_RATE',
    '  if ($rateVal -ge 0.5 -and $rateVal -le 6.0) { $synth.Options.SpeakingRate = $rateVal }',
    '  $stream = AwaitOp ($synth.SynthesizeTextToStreamAsync($t)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
    '  $usedWinRt = $true',
    '  $outFile = ' + (outWavEnv ? '$env:TTS_OUT_WAV' : '[System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ("kestrel-tts-" + [guid]::NewGuid().ToString("N") + ".wav"))'),
    '  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))',
    '  [void](AwaitOp ($reader.LoadAsync([uint32]$stream.Size)) ([uint32]))',
    '  $bytes = New-Object byte[] ([uint32]$stream.Size)',
    '  $reader.ReadBytes($bytes)',
    '  [System.IO.File]::WriteAllBytes($outFile, $bytes)',
    '  $reader.Dispose(); $stream.Dispose(); $synth.Dispose()',
    (outWavEnv
      ? '  if ($pick) { [Console]::Out.WriteLine($pick.DisplayName + "|" + $pick.Language) }'
      : '  $player = New-Object System.Media.SoundPlayer($outFile); try { $player.PlaySync() } finally { $player.Dispose(); try { [System.IO.File]::Delete($outFile) } catch {} }'),
    '} catch {',
    '  if ($usedWinRt) { throw }',
    '  Add-Type -AssemblyName System.Speech',
    '  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '  $s.Rate = ' + sapiRate,
    '  if ($env:TTS_VOICE) { try { $s.SelectVoice($env:TTS_VOICE) } catch {} }',
    (outWavEnv ? '  $s.SetOutputToWaveFile($env:TTS_OUT_WAV); $s.Speak($t); $s.SetOutputToNull()' : '  $s.Speak($t)'),
    '}'
  ].join('\n');
}

function createTTS({
  platform = process.platform,
  spawnImpl = spawn,
  findBinImpl = (name) => findBin(name, platform),
  env = process.env
} = {}) {
  let active = null;
  let speaking = false;
  let currentId = 0;

  function detect() {
    if (platform === 'win32') {
      return { available: true, engine: 'windows-winrt-onecore', fallbackEngine: 'windows-system-speech', platform, localOnly: true };
    }
    if (platform === 'darwin') {
      const bin = findBinImpl('say') || '/usr/bin/say';
      return { available: true, engine: 'macos-say', bin, platform, localOnly: true };
    }
    for (const candidate of ['espeak-ng', 'espeak', 'spd-say']) {
      const bin = findBinImpl(candidate);
      if (bin) return { available: true, engine: candidate, bin, platform, localOnly: true };
    }
    return {
      available: false, engine: 'none', platform, localOnly: true,
      fallback: 'web-speech',
      note: 'No local OS TTS command found (install espeak-ng or speech-dispatcher). Browser Web Speech API will be used as fallback.'
    };
  }

  function stop() {
    const prev = active;
    active = null;
    speaking = false;
    currentId++;
    if (prev) {
      try { prev.kill(); } catch { /* already exited */ }
      return true;
    }
    return false;
  }

  function listVoices() {
    return new Promise((resolve) => {
      if (platform === 'win32') {
        const exe = env.KESTREL_POWERSHELL || 'powershell.exe';
        const ps = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          '$seen = @{}',
          'try {',
          '  [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime] | Out-Null',
          '  foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {',
          '    $key = $v.DisplayName + "|" + $v.Language',
          '    if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; [Console]::Out.WriteLine($v.DisplayName + "`t" + $v.Language + "`t" + $v.Gender + "`twinrt") }',
          '  }',
          '} catch {}',
          'try {',
          '  Add-Type -AssemblyName System.Speech',
          '  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          '  foreach ($v in ($s.GetInstalledVoices() | Where-Object { $_.Enabled })) {',
          '    $vi = $v.VoiceInfo',
          '    $key = $vi.Name + "|" + $vi.Culture.Name',
          '    if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; [Console]::Out.WriteLine($vi.Name + "`t" + $vi.Culture.Name + "`t" + $vi.Gender + "`tsapi") }',
          '  }',
          '} catch {}'
        ].join('\n');
        let out = '';
        let child;
        try { child = spawnImpl(exe, ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); }
        catch { return resolve([]); }
        const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve([]); }, 7000);
        if (t.unref) t.unref();
        if (child.stdout) child.stdout.on('data', (d) => { out += d; });
        child.on('error', () => { clearTimeout(t); resolve([]); });
        child.on('close', () => {
          clearTimeout(t);
          const voices = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
            const [name, lang = '', gender = '', engine = 'winrt'] = line.split('\t');
            return { name: name.trim(), lang: lang.trim(), gender: gender.trim(), engine: engine.trim() };
          });
          resolve(voices);
        });
        return;
      }
      if (platform === 'darwin') {
        let out = '';
        let child;
        try { child = spawnImpl('say', ['-v', '?'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
        catch { return resolve([]); }
        const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve([]); }, 5000);
        if (t.unref) t.unref();
        if (child.stdout) child.stdout.on('data', (d) => { out += d; });
        child.on('error', () => { clearTimeout(t); resolve([]); });
        child.on('close', () => {
          clearTimeout(t);
          const voices = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
            const m = /^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\b/.exec(l);
            return m ? { name: m[1].trim(), lang: m[2].replace('_', '-'), gender: '', engine: 'say' } : { name: l.split(/\s{2,}/)[0], lang: '', gender: '', engine: 'say' };
          });
          resolve(voices);
        });
        return;
      }
      const bin = findBinImpl('espeak-ng') || findBinImpl('espeak');
      if (!bin) return resolve([]);
      let out = '';
      let child;
      try { child = spawnImpl(bin, ['--voices'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch { return resolve([]); }
      const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve([]); }, 5000);
      if (t.unref) t.unref();
      if (child.stdout) child.stdout.on('data', (d) => { out += d; });
      child.on('error', () => { clearTimeout(t); resolve([]); });
      child.on('close', () => {
        clearTimeout(t);
        const seen = new Set();
        const voices = [];
        for (const l of out.split(/\r?\n/).slice(1)) {
          const cols = l.trim().split(/\s+/);
          if (cols.length >= 4 && !seen.has(cols[3])) {
            seen.add(cols[3]);
            voices.push({ name: cols[3], lang: cols[1] || '', gender: '', engine: 'espeak' });
          }
        }
        resolve(voices);
      });
    });
  }

  function speak(rawText, { voice = '', lang = 'auto', voiceLang = '', transliterateHinglish = true, rate = 1.0 } = {}) {
    stop();
    const prep = prepareTextForVoice(rawText, { lang, voiceLang, transliterateHinglish });
    const text = prep.text;
    if (!text) return Promise.resolve({ ok: true, skipped: true, reason: 'empty' });
    const info = detect();
    if (!info.available) return Promise.resolve({ ok: false, fallback: 'web-speech', error: info.note });

    const r = clampRate(rate);
    const id = ++currentId;
    const safeVoice = String(voice || '').replace(/[^\w .()-]/g, '').slice(0, 80);

    let exe;
    let args;
    const childEnv = { ...env };
    if (platform === 'win32') {
      exe = env.KESTREL_POWERSHELL || 'powershell.exe';
      const sapiRate = Math.max(-10, Math.min(10, Math.round((r - 1.0) * 10)));
      args = ['-NoProfile', '-NonInteractive', '-Command', buildWinRtSpeakScript(sapiRate, false)];
      childEnv.TTS_VOICE = safeVoice;
      childEnv.TTS_LANG = prep.lang;
      childEnv.TTS_RATE = String(r);
    } else if (platform === 'darwin') {
      exe = info.bin || 'say';
      const wpm = Math.round(180 * r);
      args = ['-r', String(wpm), ...(safeVoice ? ['-v', safeVoice] : []), '-f', '-'];
    } else {
      exe = info.bin;
      const wpm = Math.round(165 * r);
      if (info.engine === 'spd-say') {
        args = ['-w', '-r', String(Math.max(-100, Math.min(100, Math.round((r - 1) * 100)))), '-e'];
      } else {
        args = ['-s', String(wpm), ...(safeVoice ? ['-v', safeVoice] : []), '--stdin'];
      }
    }

    return new Promise((resolve) => {
      let child;
      try {
        child = spawnImpl(exe, args, { env: childEnv, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
      } catch (e) {
        return resolve({ ok: false, error: 'Could not start speech synthesis: ' + e.message });
      }
      active = child;
      speaking = true;
      let stderr = '';
      if (child.stderr) child.stderr.on('data', (d) => { stderr += d; });
      const done = (result) => {
        if (currentId === id) { active = null; speaking = false; }
        resolve(result);
      };
      child.on('error', (e) => done({ ok: false, error: e.message }));
      child.on('close', (code) => {
        if (currentId !== id) return done({ ok: false, interrupted: true });
        if (code === 0) done({ ok: true, engine: info.engine, lang: prep.lang, transliterated: prep.transliterated, interrupted: false });
        else done({ ok: false, error: stderr.trim() || ('speech exited with ' + code) });
      });
      if (child.stdin) {
        try { child.stdin.end(text, 'utf8'); } catch { /* ignore */ }
      }
    });
  }

  function synthesizeWav(rawText, outWavPath, { voice = '', lang = 'auto', voiceLang = '', transliterateHinglish = true, rate = 1.0 } = {}) {
    const prep = prepareTextForVoice(rawText, { lang, voiceLang, transliterateHinglish });
    const text = prep.text;
    if (!text) return Promise.resolve({ ok: false, error: 'empty text' });
    if (platform !== 'win32') return Promise.resolve({ ok: false, error: 'WAV synthesis helper is currently implemented for win32' });
    const r = clampRate(rate);
    const exe = env.KESTREL_POWERSHELL || 'powershell.exe';
    const sapiRate = Math.max(-10, Math.min(10, Math.round((r - 1.0) * 10)));
    const childEnv = {
      ...env,
      TTS_VOICE: String(voice || '').replace(/[^\w .()-]/g, '').slice(0, 80),
      TTS_LANG: prep.lang,
      TTS_RATE: String(r),
      TTS_OUT_WAV: String(outWavPath)
    };
    return new Promise((resolve) => {
      let child;
      let stdout = '';
      let stderr = '';
      try {
        child = spawnImpl(exe, ['-NoProfile', '-NonInteractive', '-Command', buildWinRtSpeakScript(sapiRate, true)], { env: childEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        return resolve({ ok: false, error: e.message });
      }
      if (child.stdout) child.stdout.on('data', (d) => { stdout += d; });
      if (child.stderr) child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', (e) => resolve({ ok: false, error: e.message }));
      child.on('close', (code) => {
        if (code !== 0) return resolve({ ok: false, error: stderr.trim() || ('synthesis exited with ' + code) });
        const meta = stdout.trim().split('|');
        resolve({ ok: true, file: outWavPath, voice: meta[0] || '', voiceLang: meta[1] || '', lang: prep.lang, transliterated: prep.transliterated });
      });
      if (child.stdin) {
        try { child.stdin.end(text, 'utf8'); } catch { /* ignore */ }
      }
    });
  }

  return {
    detect, speak, stop, listVoices, synthesizeWav,
    isSpeaking: () => speaking
  };
}

module.exports = { createTTS, sanitizeSpeechText, clampRate, selectBestVoice, prepareTextForVoice };

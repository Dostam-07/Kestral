'use strict';
// First-run onboarding tour state and step definitions.

const TOUR_STEPS = [
  { id: 'welcome', title: 'Local-first privacy', body: 'Your chats, memory, reminders, tasks, and indexed files stay on this computer. There is no account gate, no telemetry, and no forced cloud.' },
  { id: 'name', title: 'What should I call you?', body: 'Optional: share a name so answers and morning plans feel personal. Stored locally in your encrypted settings.' },
  { id: 'provider', title: 'Connect an AI provider', body: 'Bring your own key (Gemini, Anthropic, OpenAI, NVIDIA, OpenRouter) or run locally with Ollama, LM Studio, llama.cpp, or vLLM. Keys are encrypted at rest and checked before saving.' },
  { id: 'voice', title: 'Voice & shortcuts', body: 'Use local speech-to-text (faster-whisper) and OS text-to-speech. Press your global shortcut for quick ask, push-to-talk, or screen guidance.' },
  { id: 'safety', title: 'Consent & kill switch', body: 'Automation asks permission before every single action, blocks password fields and secret text, and stops immediately with the panic shortcut (Ctrl/Cmd+Shift+Escape).' }
];

function createTour({ store }) {
  function status() {
    const s = store.get();
    return { completed: !!s.tourCompleted, userName: s.userName || '', steps: TOUR_STEPS };
  }

  function complete({ userName = '' } = {}) {
    const patch = { tourCompleted: true };
    if (String(userName || '').trim()) patch.userName = String(userName).trim().slice(0, 60);
    store.set(patch);
    return status();
  }

  function reset() {
    store.set({ tourCompleted: false });
    return status();
  }

  return { status, complete, reset, TOUR_STEPS };
}

module.exports = { createTour, TOUR_STEPS };

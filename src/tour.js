'use strict';
// First-run onboarding tour state and step definitions.

const TOUR_STEPS = [
  { id: 'guide', title: 'Choose your guide', body: 'Pick the companion that will point things out on your screen. You can change it anytime in Settings → Guide.' },
  { id: 'name', title: 'What should I call you?', body: 'Add a name for personal replies or leave this blank.' },
  { id: 'voice', title: 'Talk or type', body: 'Open the companion from any app. Hold the microphone to talk, or type a request. You can set up on-device recognition under Settings → Voice.' },
  { id: 'provider', title: 'Start with local commands', body: 'Try “circle Share” or “aaj ka plan batao”. For open questions, connect a local or hosted model in Settings → Connections.' },
  { id: 'safety', title: 'Stay in control', body: 'Kestrel asks before closing a browser or sending a message or email. Other supported actions run immediately. Use Guide only to point without acting, or Stop all to interrupt.' }
];

function createTour({ store }) {
  function status() {
    const s = store.get();
    return { guideStyle:s.guideStyle==='stick'?'stick':'rope', completed: !!s.tourCompleted, userName: s.userName || '', steps: TOUR_STEPS };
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

'use strict';
// Conversational replies are strings. Structured results carry a route kind.
function answerSource(reply) {
  return typeof reply === 'string' || reply?.provider ||
    ['ai', 'task', 'analysis', 'guidance', 'walkthrough'].includes(reply?.kind) ? 'AI' : 'local';
}

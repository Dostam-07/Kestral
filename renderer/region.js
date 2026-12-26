'use strict';
(function () {
  let startX = 0, startY = 0, dragging = false;
  const box = document.getElementById('box');
  const hint = document.getElementById('hint');
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'ocr';
  const hints = {
    ocr: 'Drag over text to read it with OCR. Esc cancels.',
    explain: 'Drag over something to explain. Esc cancels.',
    translate: 'Drag over text to translate. Esc cancels.',
    fix: 'Drag over text to fix grammar. Esc cancels.'
  };
  hint.textContent = hints[mode] || hints.ocr;
  function rectFrom(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }
  document.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    dragging = true;
    startX = ev.clientX; startY = ev.clientY;
    box.style.display = 'block';
    box.style.left = startX + 'px'; box.style.top = startY + 'px';
    box.style.width = '0px'; box.style.height = '0px';
  });
  document.addEventListener('mousemove', (ev) => {
    if (!dragging) return;
    const r = rectFrom({ x: startX, y: startY }, { x: ev.clientX, y: ev.clientY });
    box.style.left = r.x + 'px'; box.style.top = r.y + 'px';
    box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
  });
  document.addEventListener('mouseup', (ev) => {
    if (!dragging) return;
    dragging = false;
    const r = rectFrom({ x: startX, y: startY }, { x: ev.clientX, y: ev.clientY });
    if (r.width < 4 || r.height < 4) { window.perchRegion.cancel(); return; }
    window.perchRegion.choose(r);
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') window.perchRegion.cancel(); });
})();

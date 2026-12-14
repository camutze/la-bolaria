// Efeito do logo e das bolhas do topo do Linktree, que acompanham a rolagem. Respeita o prefers-reduced-motion.
function initializeLogoEffects() {
  const logo = document.querySelector('[data-logo-motion]');
  const blobs = [...document.querySelectorAll('.blob')];
  if (!logo || !blobs.length || !window.matchMedia) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const blobStates = blobs.map((element) => ({
    element,
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
  }));
  let active = false;
  let frameId = 0;
  let pointer = null;
  let entryAnimation = null;

  function animateBlobs() {
    frameId = 0;
    let moving = false;
    for (const blob of blobStates) {
      blob.x += (blob.targetX - blob.x) * 0.18;
      blob.y += (blob.targetY - blob.y) * 0.18;
      if (Math.abs(blob.targetX - blob.x) < 0.1) blob.x = blob.targetX;
      if (Math.abs(blob.targetY - blob.y) < 0.1) blob.y = blob.targetY;
      blob.element.style.setProperty('--blob-translate', `${blob.x.toFixed(2)}px ${blob.y.toFixed(2)}px`);
      if (blob.x !== blob.targetX || blob.y !== blob.targetY) moving = true;
    }
    if (moving) frameId = requestAnimationFrame(animateBlobs);
  }

  function updateTargets() {
    if (!pointer) {
      for (const blob of blobStates) {
        blob.targetX = 0;
        blob.targetY = 0;
      }
      logo.style.transform = '';
    } else {
      for (const blob of blobStates) {
        const bounds = blob.element.getBoundingClientRect();
        const dx = bounds.left + bounds.width / 2 - pointer.x;
        const dy = bounds.top + bounds.height / 2 - pointer.y;
        const distance = Math.hypot(dx, dy);
        const radius = 140;
        const strength = Math.max(0, 1 - distance / radius);
        const directionX = distance > 0 ? dx / distance : 1;
        const directionY = distance > 0 ? dy / distance : 0;
        const offset = strength * 36;
        blob.targetX = directionX * offset;
        blob.targetY = directionY * offset;
      }
      const bounds = logo.getBoundingClientRect();
      const centerX = bounds.left + bounds.width / 2;
      const centerY = bounds.top + bounds.height / 2;
      const dx = pointer.x - centerX;
      const dy = pointer.y - centerY;
      const distance = Math.hypot(dx, dy);
      const proximity = Math.max(0, 1 - distance / 220);
      if (proximity) {
        logo.style.transform = `translate3d(${(dx * 0.015 * proximity).toFixed(2)}px, ${(dy * 0.015 * proximity).toFixed(2)}px, 0) rotate(${(dx * 0.025 * proximity).toFixed(2)}deg) scale(${(1 + 0.025 * proximity).toFixed(3)})`;
      } else {
        logo.style.transform = '';
      }
    }
    if (!frameId) frameId = requestAnimationFrame(animateBlobs);
  }

  function onPointerMove(event) {
    pointer = { x: event.clientX, y: event.clientY };
    updateTargets();
  }

  function onPointerDown(event) {
    if (event.pointerType === 'touch') onPointerMove(event);
  }

  function clearPointer(event) {
    if (event?.pointerType && event.pointerType !== 'touch') return;
    pointer = null;
    updateTargets();
  }

  function start() {
    if (active || reducedMotion.matches) return;
    active = true;
    if (typeof logo.animate === 'function') {
      entryAnimation = logo.animate([
        { opacity: 0, transform: 'scale(0.92) rotate(-4deg)' },
        { opacity: 1, transform: 'scale(1) rotate(0deg)' },
      ], { duration: 650, easing: 'cubic-bezier(0.2, 0.7, 0.25, 1)' });
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', clearPointer, { passive: true });
    window.addEventListener('pointercancel', clearPointer, { passive: true });
    window.addEventListener('pointerleave', clearPointer, { passive: true });
    window.addEventListener('scroll', updateTargets, { passive: true });
    window.addEventListener('resize', updateTargets, { passive: true });
  }

  function stop() {
    if (!active) return;
    active = false;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', clearPointer);
    window.removeEventListener('pointercancel', clearPointer);
    window.removeEventListener('pointerleave', clearPointer);
    window.removeEventListener('scroll', updateTargets);
    window.removeEventListener('resize', updateTargets);
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    pointer = null;
    logo.style.transform = '';
    for (const blob of blobStates) {
      blob.x = 0;
      blob.y = 0;
      blob.targetX = 0;
      blob.targetY = 0;
      blob.element.style.setProperty('--blob-translate', '0px 0px');
    }
    entryAnimation?.cancel();
    entryAnimation = null;
  }

  const onMotionPreferenceChange = () => {
    if (reducedMotion.matches) stop();
    else start();
  };
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', onMotionPreferenceChange);
  } else {
    reducedMotion.addListener(onMotionPreferenceChange);
  }
  start();
}

initializeLogoEffects();

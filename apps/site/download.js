function detectPlatform() {
  const ua = navigator.userAgent || '';
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  if (/win/i.test(platform) || /windows/i.test(ua)) return 'win';
  if (/mac/i.test(platform) || /macintosh|mac os/i.test(ua)) return 'mac';
  return 'other';
}

function applyPlatformRecommendation(detected) {
  const heroCta = document.querySelector('[data-hero-cta]');
  const heroLabel = document.querySelector('[data-hero-label]');
  const heroPlatform = document.querySelector('[data-hero-platform]');

  if (detected === 'win') {
    if (heroCta) heroCta.dataset.asset = '-x64.exe';
    if (heroLabel) heroLabel.textContent = 'Download for Windows';
    if (heroPlatform) heroPlatform.textContent = 'Windows · x64';
  } else if (detected === 'other') {
    if (heroPlatform) heroPlatform.textContent = 'macOS & Windows';
  }

  for (const group of document.querySelectorAll('.dl-group')) {
    const isMatch = group.dataset.platform === detected;
    const badge = group.querySelector('.dl-detected');
    if (badge) badge.hidden = !isMatch;
  }

  const preferredSuffix = detected === 'win' ? '-x64.exe' : '-arm64.dmg';
  for (const button of document.querySelectorAll('.dl-item-btn')) {
    button.classList.toggle('primary', button.dataset.asset === preferredSuffix);
  }
}

function setupHeaderAndNav() {
  const header = document.querySelector('header');
  const progress = header?.querySelector('.progress');
  const nav = header?.querySelector('nav');
  const pill = nav?.querySelector('.nav-pill');
  const navLinks = [...(nav?.querySelectorAll('a') ?? [])];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  let rafId = 0;

  function placePill(link) {
    if (!pill) return;
    if (!link) {
      pill.removeAttribute('data-active');
      return;
    }
    pill.style.width = link.offsetWidth + 'px';
    pill.style.transform = 'translateX(' + link.offsetLeft + 'px)';
    pill.setAttribute('data-active', '');
  }

  if (nav) {
    for (const link of navLinks) {
      link.addEventListener('pointerenter', () => {
        if (!finePointer.matches) return;
        placePill(link);
      });
    }
    nav.addEventListener('pointerleave', () => placePill(null));
  }

  function update() {
    rafId = 0;
    const scrollY = window.scrollY;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    header?.classList.toggle('scrolled', scrollY > 12);
    if (progress && !motion.matches) {
      progress.style.transform = 'scaleX(' + Math.min(1, Math.max(0, scrollY / maxScroll)).toFixed(4) + ')';
    }
  }

  function requestUpdate() {
    if (!rafId) rafId = requestAnimationFrame(update);
  }

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  motion.addEventListener('change', requestUpdate);
  update();
}

function setupTerminalCopy() {
  const button = document.querySelector('.copy-btn');
  const code = document.querySelector('#start pre code');
  if (!button || !code) return;
  let resetTimer;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      button.textContent = 'Copied';
      button.setAttribute('data-copied', '');
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        button.textContent = 'Copy';
        button.removeAttribute('data-copied');
      }, 1800);
    } catch {}
  });
}

applyPlatformRecommendation(detectPlatform());
setupHeaderAndNav();
setupTerminalCopy();

const RELEASE_API = 'https://api.github.com/repos/kairo-18/probe/releases/latest';
const RELEASES_FALLBACK = 'https://github.com/kairo-18/probe/releases/latest';

function detectPlatform() {
  const ua = navigator.userAgent || '';
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  if (/win/i.test(platform) || /windows/i.test(ua)) return 'win';
  if (/mac/i.test(platform) || /macintosh|mac os/i.test(ua)) return 'mac';
  return 'other';
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? Math.round(mb) + ' MB' : mb.toFixed(1) + ' MB';
}

function formatDate(iso) {
  if (typeof iso !== 'string') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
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

function hydrateRelease() {
  fetch(RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((release) => {
      if (!release) return;
      const assets = Array.isArray(release.assets) ? release.assets : [];

      const versionEl = document.querySelector('[data-release-version]');
      const manifestVersionEl = document.querySelector('[data-manifest-version]');
      const dateEl = document.querySelector('[data-release-date]');
      const releaseLink = document.querySelector('[data-release-link]');
      if (typeof release.tag_name === 'string') {
        if (versionEl) versionEl.textContent = release.tag_name;
        if (manifestVersionEl) manifestVersionEl.textContent = release.tag_name;
      }
      const formattedDate = formatDate(release.published_at);
      if (formattedDate && dateEl) {
        dateEl.textContent = formattedDate;
      }
      if (typeof release.html_url === 'string' && release.html_url.startsWith('https://') && releaseLink) {
        releaseLink.href = release.html_url;
      }

      for (const link of document.querySelectorAll('a[data-asset]')) {
        const suffix = link.dataset.asset;
        const match = assets.find((asset) => typeof asset?.name === 'string' && asset.name.endsWith(suffix));
        if (typeof match?.browser_download_url === 'string' && match.browser_download_url.startsWith('https://')) {
          link.href = match.browser_download_url;
        } else {
          link.href = RELEASES_FALLBACK;
        }
      }

      for (const meta of document.querySelectorAll('[data-asset-meta]')) {
        const suffix = meta.dataset.assetMeta;
        const match = assets.find((asset) => typeof asset?.name === 'string' && asset.name.endsWith(suffix));
        const ext = suffix.endsWith('.exe') ? '.exe' : '.dmg';
        const size = formatBytes(match?.size);
        meta.textContent = size || ext;
      }
    })
    .catch(() => {});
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
hydrateRelease();
setupHeaderAndNav();
setupTerminalCopy();

const RELEASE_API = 'https://api.github.com/repos/kairo-18/probe/releases/latest';
const RELEASES_FALLBACK = 'https://github.com/kairo-18/probe/releases/latest';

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

function hydrateRelease() {
  fetch(RELEASE_API, {
    cache: 'no-cache',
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

hydrateRelease();

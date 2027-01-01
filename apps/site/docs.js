const download = document.querySelector('dialog[aria-labelledby="download-title"]');
if (download) {
  for (const button of document.querySelectorAll('button[aria-haspopup="dialog"]')) {
    button.onclick = () => download.showModal();
  }
  download.querySelector('a[href="#install"]')?.addEventListener('click', () => download.close());
  download.onclick = (event) => {
    if (event.target === download) download.close();
  };

  fetch('https://api.github.com/repos/kairo-18/probe/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((release) => {
      const assets = Array.isArray(release?.assets) ? release.assets : [];
      for (const link of download.querySelectorAll('a[data-asset]')) {
        const suffix = link.dataset.asset;
        const match = assets.find((asset) => typeof asset?.name === 'string' && asset.name.endsWith(suffix));
        if (typeof match?.browser_download_url === 'string' && match.browser_download_url.startsWith('https://')) {
          link.href = match.browser_download_url;
        }
      }
    })
    .catch(() => {});
}

// Header scroll state, reading progress bar, and sidebar active section tracking
function setupScrollTracking() {
  const header = document.querySelector('header');
  const progress = header?.querySelector('.progress');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const tocLinks = [...document.querySelectorAll('.docs-nav-list a')];
  const mobileLabel = document.querySelector('.docs-mobile-current');
  const outline = document.querySelector('.docs-outline-links');
  const sections = tocLinks.map((link) => {
    const target = document.querySelector(link.hash);
    const headings = [target, ...target.querySelectorAll('h3')];
    const links = headings.map((heading) => {
      const jump = document.createElement('a');
      jump.href = '#' + heading.id;
      jump.textContent = heading === target ? target.querySelector('h2').textContent : heading.textContent;
      return jump;
    });
    return { link, target, headings, links };
  });

  let activeSection;
  let activeJump;
  let pinnedHeading;
  let viewportWidth = window.innerWidth;
  let rafId = 0;

  function update() {
    rafId = 0;
    if (viewportWidth !== window.innerWidth) {
      pinnedHeading?.scrollIntoView({ behavior: 'instant' });
      viewportWidth = window.innerWidth;
    }
    const scrollY = window.scrollY;
    const viewportHeight = window.innerHeight;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - viewportHeight);

    header?.classList.toggle('scrolled', scrollY > 12);

    if (progress && !motion.matches) {
      const ratio = Math.min(1, Math.max(0, scrollY / maxScroll));
      progress.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }

    const marker = scrollY >= maxScroll - 1 ? Infinity : 144;
    const section = sections.findLast(({ target }) => target.getBoundingClientRect().top <= marker) ?? sections[0];
    if (section !== activeSection) {
      activeSection?.link.removeAttribute('aria-current');
      activeSection = section;
      section.link.setAttribute('aria-current', 'true');
      mobileLabel.textContent = section.link.textContent;
      outline.replaceChildren(...section.links);
    }

    const index = section.headings.findLastIndex((heading) => heading.getBoundingClientRect().top <= marker);
    const heading = section.headings[Math.max(0, index)];
    const top = heading.getBoundingClientRect().top;
    pinnedHeading = top >= 90 && top <= 144 && location.hash === '#' + heading.id ? heading : null;
    const jump = section.links[Math.max(0, index)];
    if (jump !== activeJump) {
      activeJump?.removeAttribute('aria-current');
      activeJump = jump;
      jump.setAttribute('aria-current', 'location');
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

// Copy buttons for every code block
function setupCodeCopy() {
  for (const button of document.querySelectorAll('.copy-btn')) {
    const code = button.closest('.code-block')?.querySelector('pre code');
    if (!code) continue;
    let timer;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent.trim());
        button.textContent = 'Copied';
        button.setAttribute('data-copied', '');
      } catch {
        button.textContent = 'Copy failed';
        button.removeAttribute('data-copied');
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = 'Copy';
        button.removeAttribute('data-copied');
      }, 1800);
    });
  }
}

// Sidebar section filter + '/' keyboard shortcut
function setupSidebarFilter() {
  const input = document.querySelector('.docs-search');
  const groups = [...document.querySelectorAll('.docs-nav-group')];
  const empty = document.querySelector('.docs-search-empty');
  if (!input) return;

  function filter() {
    const query = input.value.trim().toLowerCase();
    let totalVisible = 0;

    for (const group of groups) {
      const items = [...group.querySelectorAll('li')];
      let groupVisible = 0;
      for (const item of items) {
        const text = (item.textContent + ' ' + (item.dataset.keywords || '')).toLowerCase();
        const matches = !query || text.includes(query);
        item.hidden = !matches;
        if (matches) groupVisible++;
      }
      group.hidden = groupVisible === 0;
      totalVisible += groupVisible;
    }

    if (empty) empty.style.display = totalVisible === 0 ? 'block' : 'none';
  }

  input.addEventListener('input', filter);

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    if (event.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (download.open) return;
      if (input.closest('dialog:not([open])')) document.querySelector('.docs-mobile-toggle').click();
      input.focus();
      input.select();
    } else if (event.key === 'Escape' && document.activeElement === input) {
      if (input.value) event.preventDefault();
      input.value = '';
      filter();
      input.blur();
    }
  });
}

// Mobile navigation drawer
function setupMobileDrawer() {
  const toggle = document.querySelector('.docs-mobile-toggle');
  const sidebar = document.querySelector('.docs-sidebar');
  const menu = document.querySelector('#docs-menu');
  const shell = sidebar.parentElement;
  const mobile = matchMedia('(max-width: 900px)');

  function placeSidebar() {
    if (mobile.matches) menu.append(sidebar);
    else {
      menu.close();
      shell.prepend(sidebar);
    }
  }

  toggle.addEventListener('click', () => {
    menu.showModal();
    toggle.setAttribute('aria-expanded', 'true');
  });
  menu.addEventListener('close', () => toggle.setAttribute('aria-expanded', 'false'));
  menu.addEventListener('click', (event) => {
    if (event.target.closest('a') || event.clientX > menu.getBoundingClientRect().right) menu.close();
  });
  mobile.addEventListener('change', placeSidebar);
  placeSidebar();
}

setupScrollTracking();
setupCodeCopy();
setupSidebarFilter();
setupMobileDrawer();

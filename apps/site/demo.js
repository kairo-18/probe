const download = document.querySelector('dialog');
for (const button of document.querySelectorAll('button[aria-haspopup="dialog"]')) {
  button.onclick = () => {
    download.showModal();
    schedule();
  };
}
download.querySelector('a[href="#start"]').onclick = () => download.close();
download.onclick = (event) => {
  if (event.target === download) download.close();
};
download.onclose = () => schedule();

// Resolve direct download URLs from the latest GitHub release; links fall back to /releases/latest.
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

const stage = document.querySelector('.window');
const camera = stage.querySelector('.camera');
const cursor = stage.querySelector('.cursor');
const frame = stage.querySelector('iframe');
const initialWindow = frame.srcdoc;
const toggle = document.querySelector('figcaption button');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let paused = motion.matches;
let visible = false;
let timer;
let tick = 0;
const replayStart = 15;
const tourEnd = 26;

// Give Probe a desktop or narrow window, then fit that window into the page.
new ResizeObserver(() => {
  const available = stage.clientWidth;
  const narrow = available < 700;
  const width = narrow ? Math.max(480, available) : 1360;
  const height = narrow ? 640 : 850;
  frame.width = width;
  frame.height = height;
  frame.style.transform = 'scale(' + available / width + ')';
  stage.style.height = (height * available) / width + 'px';
}).observe(stage);

function schedule() {
  clearTimeout(timer);
  toggle.textContent = tick === tourEnd ? 'Restart tour' : paused ? 'Play tour' : 'Pause tour';
  const running = visible && !paused && !document.hidden && !download.open && tick !== tourEnd;
  if (!running) {
    cursor.style.opacity = 0;
    camera.classList.remove('zoom');
  }
  if (tick === tourEnd) return;
  if (tick > replayStart) {
    const action = running ? 'Play' : 'Pause';
    frame.contentDocument.querySelector('#view-panel button[aria-label="' + action + '"]')?.click();
  }
  if (!running) return;
  timer = setTimeout(advance, 500);
}

function advance() {
  const app = frame.contentDocument;
  const sample = frame.contentWindow.probeMock;
  if (sample && app.getElementById('view-tab-live')) {
    tick++;
    if (tick === 6 || tick === 10) app.querySelector('button[title="G"]')?.click();
    if (!motion.matches) guide(app);
    if (tick < replayStart) sample.advance(1);
    // Start three seconds before Skerry returns the duplicate booking.
    if (tick === replayStart) sample.open('probe://s1?t=88');
    if (tick === tourEnd) app.getElementById('view-tab-findings').click();
  }
  schedule();
}

// Target the rendered controls so the pointer follows Probe’s narrow layout too.
function pointAt(app, selector) {
  const target = app.querySelector(selector);
  if (!target) return;
  const box = target.getBoundingClientRect();
  cursor.className = 'cursor';
  cursor.style.left = ((box.left + box.width / 2) / frame.clientWidth) * 100 + '%';
  cursor.style.top = ((box.top + box.height / 2) / frame.clientHeight) * 100 + '%';
  cursor.style.opacity = 1;
}

function guide(app) {
  if (tick === 1) {
    camera.classList.add('zoom');
    pointAt(app, '[data-t="pay"]');
  }
  if (tick === 3) cursor.classList.add('double');
  if (tick === 5) {
    camera.classList.remove('zoom');
    pointAt(app, 'button[title="G"]');
  }
  if (tick === 6) cursor.classList.add('click');
  if (tick === 7) cursor.style.opacity = 0;
  if (tick === 10) camera.classList.add('zoom');
  if (tick === 11) pointAt(app, '[data-t="refs"]');
  if (tick === replayStart - 2) {
    camera.classList.remove('zoom');
    pointAt(app, '#view-tab-replay');
  }
  if (tick === replayStart || tick === tourEnd - 1) cursor.classList.add('click');
  if (tick === replayStart + 1) cursor.style.opacity = 0;
  if (tick === tourEnd - 3) pointAt(app, '#view-tab-findings');
  const gridChange = tick === 6 || tick === 10;
  if (gridChange || tick === replayStart || tick === tourEnd) {
    app.getElementById(gridChange ? 'tester-panel' : 'view-panel')?.animate(
      [
        { opacity: 0.5, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' },
    );
  }
}

function takeControl() {
  tick = tourEnd;
  schedule();
}

function listenForInteraction() {
  const app = frame.contentDocument;
  app.addEventListener('pointerdown', takeControl);
  app.addEventListener('keydown', takeControl);
}
frame.addEventListener('load', listenForInteraction);
listenForInteraction();

toggle.onclick = () => {
  if (tick === tourEnd) {
    tick = 0;
    paused = false;
    frame.srcdoc = initialWindow;
  } else paused = !paused;
  schedule();
};
motion.onchange = () => {
  paused = motion.matches;
  schedule();
};
document.addEventListener('visibilitychange', schedule);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  schedule();
}).observe(stage);

// Scroll-triggered reveals, masked headings, and blueprint hairline draws (fire once).
function setupScrollReveals() {
  const groups = [
    {
      trigger: document.querySelector('#features'),
      items: [
        { element: document.querySelector('#features h2'), delay: 0, kind: 'heading' },
        { element: document.querySelector('#summary'), delay: 60, duration: 420, distance: 10 },
      ],
    },
    {
      trigger: document.querySelector('#features .grid'),
      items: [...document.querySelectorAll('#features article')].map((element, index) => ({
        element,
        delay: [0, 50, 100, 145, 185, 220][index] ?? 220,
        duration: 420,
        distance: 12,
      })),
    },
    {
      trigger: document.querySelector('#start'),
      items: [
        { element: document.querySelector('#start h2'), delay: 20, kind: 'heading' },
        { element: document.querySelector('#start > div > p'), delay: 80, duration: 420, distance: 10 },
        { element: document.querySelector('#start > div > a'), delay: 120, duration: 400, distance: 8 },
        { element: document.querySelector('#start .terminal'), delay: 90, duration: 460, distance: 14, scale: 0.985 },
      ],
    },
    {
      trigger: document.querySelector('#faq'),
      items: [
        { element: document.querySelector('#faq h2'), delay: 0, kind: 'heading' },
        ...[...document.querySelectorAll('#faq details')].map((element, index) => ({
          element,
          delay: [50, 95, 135, 170, 200][index] ?? 200,
          duration: 400,
          distance: 8,
          drawLine: true,
        })),
      ],
    },
  ];

  const groupByTrigger = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const items = groupByTrigger.get(entry.target) ?? [];
        for (const item of items) item.element.setAttribute('data-visible', '');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -60px 0px' },
  );

  for (const group of groups) {
    if (!group.trigger) continue;
    const validItems = group.items.filter((item) => item.element);
    // Do not hide sections already in or above the viewport on initial load (e.g. hash links or reload).
    if (group.trigger.getBoundingClientRect().top < window.innerHeight * 0.92) continue;
    for (const item of validItems) {
      if (item.kind === 'heading') {
        item.element.classList.add('reveal-heading');
        item.element.style.setProperty('--delay', item.delay + 'ms');
      } else if (item.kind === 'line') {
        item.element.classList.add('draw-line');
        item.element.style.setProperty('--line-delay', item.delay + 'ms');
      } else {
        item.element.classList.add('reveal');
        item.element.style.setProperty('--delay', item.delay + 'ms');
        item.element.style.setProperty('--reveal-duration', item.duration + 'ms');
        item.element.style.setProperty('--reveal-y', item.distance + 'px');
        if (item.scale) item.element.style.setProperty('--reveal-scale', String(item.scale));
        if (item.drawLine) {
          item.element.classList.add('draw-line');
          item.element.style.setProperty('--line-delay', item.delay + 'ms');
        }
      }
    }
    groupByTrigger.set(group.trigger, validItems);
    observer.observe(group.trigger);
  }
}

// Sticky frosted header, gliding nav pill, reading progress hairline, and subtle scroll depth.
function setupScrollDepth() {
  const header = document.querySelector('header');
  const progress = header?.querySelector('.progress');
  const nav = header?.querySelector('nav');
  const pill = nav?.querySelector('.nav-pill');
  const navLinks = [...(nav?.querySelectorAll('a') ?? [])];
  const sections = navLinks
    .map((link) => {
      const href = link.getAttribute('href');
      return { link, target: href?.startsWith('#') ? document.querySelector(href) : null };
    })
    .filter((item) => item.target);
  const field = document.querySelector('.field');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

  let activeLink = null;
  let hoveredLink = null;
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
        hoveredLink = link;
        placePill(link);
      });
    }
    nav.addEventListener('pointerleave', () => {
      hoveredLink = null;
      placePill(activeLink);
    });
  }

  function update() {
    rafId = 0;
    const scrollY = window.scrollY;
    const viewportHeight = window.innerHeight;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - viewportHeight);

    header?.classList.toggle('scrolled', scrollY > 12);

    if (progress && !motion.matches) {
      const ratio = Math.min(1, Math.max(0, scrollY / maxScroll));
      progress.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }

    // Track active nav section based on scroll position.
    const marker = scrollY + viewportHeight * 0.34;
    let nextActive = null;
    for (const item of sections) {
      const top = item.target.getBoundingClientRect().top + scrollY;
      if (marker >= top) nextActive = item.link;
    }
    if (nextActive !== activeLink) {
      activeLink?.removeAttribute('aria-current');
      activeLink = nextActive;
      activeLink?.setAttribute('aria-current', 'true');
      if (!hoveredLink) placePill(activeLink);
    }

    const drift = motion.matches ? 0 : Math.min(48, scrollY * 0.08);
    field.style.transform = 'translateY(' + drift + 'px)';
  }

  function requestUpdate() {
    if (!rafId) rafId = requestAnimationFrame(update);
  }

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', () => {
    requestUpdate();
    placePill(hoveredLink ?? activeLink);
  });
  motion.addEventListener('change', requestUpdate);
  update();
}

// Smooth, interruptible WAAPI expand/collapse for FAQ accordions.
function setupFaqAccordions() {
  const easeOut = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const states = new WeakMap();

  for (const item of document.querySelectorAll('#faq details')) {
    const summary = item.querySelector('summary');
    const content = item.querySelector('p');
    if (!summary || !content) continue;

    summary.addEventListener('click', (event) => {
      if (motion.matches) return;
      event.preventDefault();

      const current = states.get(item);
      const isClosing = current ? current.direction === 'open' : item.open;
      const startHeight = item.getBoundingClientRect().height;
      if (current) {
        current.heightAnim.cancel();
        current.contentAnim.cancel();
      }

      if (!isClosing) {
        item.open = true;
        const endHeight = item.getBoundingClientRect().height;
        item.style.overflow = 'hidden';
        const heightAnim = item.animate([{ height: startHeight + 'px' }, { height: endHeight + 'px' }], {
          duration: 220,
          easing: easeOut,
        });
        const contentAnim = content.animate(
          [
            { opacity: 0, transform: 'translateY(-4px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 200, easing: easeOut },
        );
        const state = { direction: 'open', heightAnim, contentAnim };
        states.set(item, state);
        heightAnim.onfinish = () => {
          if (states.get(item) !== state) return;
          item.style.overflow = '';
          states.delete(item);
        };
      } else {
        const fullHeight = item.getBoundingClientRect().height;
        const contentStyle = getComputedStyle(content);
        const contentSpace = content.getBoundingClientRect().height + parseFloat(contentStyle.marginTop);
        const endHeight = Math.max(0, fullHeight - contentSpace);
        item.style.overflow = 'hidden';
        const heightAnim = item.animate([{ height: startHeight + 'px' }, { height: endHeight + 'px' }], {
          duration: 180,
          easing: easeOut,
        });
        const contentAnim = content.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 140,
          easing: 'ease-out',
        });
        const state = { direction: 'close', heightAnim, contentAnim };
        states.set(item, state);
        heightAnim.onfinish = () => {
          if (states.get(item) !== state) return;
          item.open = false;
          item.style.overflow = '';
          states.delete(item);
        };
      }
    });
  }
}

// Copy-to-clipboard button in the dark terminal card.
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

setupScrollReveals();
setupScrollDepth();
setupFaqAccordions();
setupTerminalCopy();

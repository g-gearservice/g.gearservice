// Page-wide client JS: slowed smooth scroll and the one-shot scroll reveal.
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

const root = document.documentElement;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Slower, eased wheel scroll. lerp/wheelMultiplier are the speed knobs (Lenis defaults: 0.1 / 1).
// Touch stays native: JS-driven touch (syncTouch) dropped frames on phones.
// Anchor offset = sticky header height (matches scroll-padding-top in global.css).
const coarse = matchMedia('(pointer: coarse)').matches;
const lenis = !reduce && !coarse ? new Lenis({ autoRaf: true, lerp: 0.07, wheelMultiplier: 0.7, anchors: { offset: -42 } }) : null;

// 'scrolllock' (Work.astro, while the pointer is over the playing embed): the page holds still. stop() also kills Lenis' glide;
// html.scroll-locked (global.css) stops native scroll, which the embed would otherwise chain into.
addEventListener('scrolllock', (e) => {
  const on = (e as CustomEvent<boolean>).detail;
  if (on) lenis?.stop(); else lenis?.start();
  root.classList.toggle('scroll-locked', on);
});

const io = new IntersectionObserver(
  (entries) => {
    let i = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const t = (watched.get(e.target) ?? e.target) as HTMLElement;
      t.style.setProperty('--i', String(Math.min(i++, 5))); // 60ms steps, capped
      t.classList.add('is-in');
      io.unobserve(e.target);
    }
  },
  { rootMargin: '0px 0px -8% 0px', threshold: 0.01 },
);
// clip-path reveals (part / rise) start clipped to nothing, and a zero-area target never intersects: watch the parent for them
const watched = new Map<Element, Element>();
document.querySelectorAll('[data-reveal], [data-reveal-item]').forEach((el) => {
  const box = el.matches('[data-reveal=part], [data-reveal=rise]') ? el.parentElement! : el;
  watched.set(box, el);
  io.observe(box);
});
root.classList.add('motion-ready');

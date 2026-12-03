// Page-wide client JS: the slowed smooth scroll, and nothing else (the motion itself is CSS - styles/motion.css).
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

const root = document.documentElement;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Slower, eased wheel scroll. lerp/wheelMultiplier are the speed knobs (Lenis defaults: 0.1 / 1).
// Touch stays native: JS-driven touch (syncTouch) dropped frames on phones.
const coarse = matchMedia('(pointer: coarse)').matches;
const lenis = !reduce && !coarse ? new Lenis({ autoRaf: true, lerp: 0.07, wheelMultiplier: 0.7, anchors: true }) : null;

// 'scrolllock' (Embed.astro, while the pointer is over the playing embed): the page holds still. stop() also kills Lenis' glide;
// html.scroll-locked (global.css) stops native scroll, which the embed would otherwise chain into.
addEventListener('scrolllock', (e) => {
  const on = (e as CustomEvent<boolean>).detail;
  if (on) lenis?.stop(); else lenis?.start();
  root.classList.toggle('scroll-locked', on);
});

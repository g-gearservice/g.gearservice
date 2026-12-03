// All landing copy, kept out of markup. The page says four things: where the team is heading (direction), what it
// thinks looks right (taste), what it has made (made) and what it wants to do next (next).
import type { MarkPart } from './marks';

// col: the grid column (of 8) each tab sits on in the header
export const nav = [
  { href: '#direction', label: 'Direction', col: 2 },
  { href: '#taste', label: 'Taste', col: 4 },
  { href: '#made', label: 'Made', col: 5 },
  { href: '#next', label: 'Next', col: 6 },
  { href: '#contact', label: 'Contact', col: 8 },
];

export const hero = {
  tag: ['Two arcs, one lens.', 'Alpha, Delta and one lead.'],
  title: 'A product team in Seoul. We make small software and keep it running after launch.',
  place: 'Seoul, KR',
};

// part: the part of the mark that fills in while the chapter is on screen (T = alpha, B = delta, C = the lead)
export const direction = {
  label: 'Direction',
  title: ['Small software,', 'finished and', 'kept running.'],
  chapters: [
    {
      part: 'T',
      who: 'Alpha · planning, design, feedback',
      title: 'Decide the shape before building',
      body: 'Planning and design come first. A piece of work gets a shape and an order before anyone writes code, and it comes back to the same people for bug finding at the end.',
    },
    {
      part: 'B',
      who: 'Delta · service, frontend, backend, security',
      title: 'Build it to run, then look again',
      body: 'The screen and what sits behind it are built together. Before anything ships, the same work is reviewed once more from a security point of view.',
    },
    {
      part: 'C',
      who: 'Pistolinkr · lead',
      title: 'Keep one direction through all of it',
      body: 'One lead sets the direction and keeps every workstream moving, so planning, building and operations stay a single flow from the first note to the retro.',
    },
  ] as { part: MarkPart; who: string; title: string; body: string }[],
};

export const taste = {
  label: 'Taste',
  title: 'The look we are after.',
  // set large; each word lights up as the paragraph crosses the screen
  say: 'We draw in lines before we fill anything in. Type stays small, except for one large sentence. Color is used once, where it means something. Nothing moves unless it shows you what changed.',
  specs: [
    { id: 'line', title: 'Line before fill', body: 'The mark is drawn as an outline. A part fills in only when the page is talking about it.' },
    { id: 'type', title: 'Four type sizes', body: 'Switzer for Latin and Pretendard for Hangul, in four sizes across the whole page.' },
    { id: 'color', title: 'One page, six colorways', body: 'Every section reads the same few tokens, so one line of data recolors the site. Pick one.' },
    { id: 'motion', title: 'Motion that reports a change', body: 'Only position and opacity move, on one ease-out curve. Ask your system for less motion and it stops.' },
  ],
};

export const made = {
  label: 'Made',
  feature: {
    name: 'regiontype.com',
    kind: 'Web game',
    status: 'Live',
    desc: 'A typing game that teaches Seoul place names. Press play to try it here.',
    href: 'https://regiontype.com',
  },
  // src: the same page served from this site, shown live as a miniature
  tools: [
    {
      name: 'Untitledboard',
      kind: 'Team board',
      status: 'In daily use',
      desc: 'One board for the links, boards and packages our team shares. It works offline.',
      href: 'https://gdotgear.services/untitledboard/',
      src: '/untitledboard/',
    },
    {
      name: 'Companior',
      kind: 'Folder compare',
      status: 'In daily use',
      desc: 'Compares your folder with the team workspace and lists the files that differ. File contents stay on your computer.',
      href: 'https://companior.gdotgear.services/',
      src: '/companior/',
    },
  ],
  rows: [
    { name: 'regiontype for Mac', kind: 'macOS app', status: 'In progress' },
    { name: 'minimetrotype', kind: 'Typing game', status: 'Experiment' },
    { name: 'reportal', kind: 'Chrome extension for the school portal', status: 'Experiment' },
  ],
};

export const next = {
  label: 'Next',
  title: 'Things we want to do next.',
  body: 'A wish list in rough order. None of it has a date.',
  items: [
    { title: 'Finish regiontype for Mac', body: 'The Seoul typing game as a macOS app. It is in progress now.', tags: 'macOS · in progress' },
    { title: 'Tell people about regiontype', body: 'regiontype.com is live and its marketing has not started. That is the next entry on our work log.', tags: 'Marketing · planned' },
    { title: 'Make minimetrotype a full game', body: 'Today it is a typing-game experiment. We want to find out whether it holds up as a game of its own.', tags: 'Web game · experiment' },
    { title: 'Take reportal out of the experiment stage', body: 'A Chrome extension that restyles the school portal. We want it stable enough for people outside the team to install.', tags: 'Chrome extension · experiment' },
    { title: 'Open our own tools to other teams', body: 'Untitledboard and Companior were built for our own team. We would like to see whether they work for a team that is not us.', tags: 'Untitledboard · Companior' },
    { title: 'Work with people outside the team', body: 'Collaboration, interviews, hiring and feedback are all welcome. Bring an idea, a question or a problem worth solving.', tags: 'Open now' },
  ],
};

export const contact = {
  label: 'Contact',
  title: 'Let’s cross paths.',
  body: 'Collaboration, interviews, hiring, feedback. One address reaches the whole team.',
  email: 'g@gearservicevanguard.com',
  github: { label: 'g-gearservice', href: 'https://github.com/g-gearservice' },
};

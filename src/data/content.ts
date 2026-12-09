// All landing copy, kept out of markup. The page says four things: where the team is heading (direction), what it
// thinks looks right (taste), what it has made (made) and what it wants to do next (next).
export const nav = [
  { href: '#direction', label: 'Direction' },
  { href: '#taste', label: 'Taste' },
  { href: '#made', label: 'Made' },
  { href: '#next', label: 'Next' },
  { href: '#contact', label: 'Contact' },
];

export const hero = {
  tag: ['Two arcs, one lens.', 'Alpha, Delta and one lead.'],
  title: 'A product team in Seoul.',
  say: 'We make small software and keep it running after launch.',
  place: 'Seoul, KR',
};

export const direction = {
  label: 'Direction',
  title: ['Small software,', 'finished and', 'kept running.'],
  chapters: [
    {
      who: 'Alpha · planning, design, feedback',
      title: 'Decide the shape before building',
      body: 'Planning and design come first. A piece of work gets a shape and an order before anyone writes code, and it comes back to the same people for bug finding at the end.',
    },
    {
      who: 'Delta · service, frontend, backend, security',
      title: 'Build it to run, then look again',
      body: 'The screen and what sits behind it are built together. Before anything ships, the same work is reviewed once more from a security point of view.',
    },
    {
      who: 'Pistolinkr · lead',
      title: 'Keep one direction through all of it',
      body: 'One lead sets the direction and keeps every workstream moving, so planning, building and operations stay a single flow from the first note to the retro.',
    },
  ],
};

export const taste = {
  label: 'Taste',
  title: 'The look we are after.',
  // set large; each word lights up as the paragraph crosses the screen
  say: 'Type stays small, except for one large sentence. Color is used once, where it means something. Nothing moves unless it shows you what changed.',
  specs: [
    { id: 'type', title: 'Four type sizes', body: 'Switzer for Latin and Pretendard for Hangul, in four sizes across the whole page.' },
    { id: 'color', title: 'One page, six colorways', body: 'Every section reads the same few tokens, so one line of data recolors the site. Pick one.' },
    { id: 'motion', title: 'Motion that reports a change', body: 'Only position and opacity move, on one ease-out curve. Ask your system for less motion and it stops.' },
  ],
};

// feature: playable in place (Embed.astro). Andeville's site refuses to be framed, so it is a link with its facts.
export const made = {
  label: 'Made',
  items: [
    {
      name: 'regiontype.com',
      kind: 'Web game',
      status: 'Live',
      desc: 'A typing game that teaches Seoul place names. Press play to try it here.',
      href: 'https://regiontype.com',
      embed: true,
    },
    {
      name: 'andeville.app',
      kind: 'macOS app',
      status: 'Live',
      desc: 'A notch hub for the MacBook. The notch becomes a live island, plays what you are listening to and unlocks your Mac with your face, on-device.',
      href: 'https://andeville.app',
      embed: false,
    },
  ],
};

export const next = {
  label: 'Next',
  title: 'Now, and after that.',
  now: [
    { title: 'regiontype for Mac', body: 'The Seoul typing game as a macOS app.' },
    { title: 'Andeville updates', body: 'Face unlock, the island and the player, one release at a time.' },
  ],
  later: [
    { title: 'Tell people about regiontype', body: 'The game is live; its marketing has not started.' },
    { title: 'minimetrotype', body: 'Find out whether the typing experiment holds up as a game of its own.' },
    { title: 'reportal', body: 'Make the school-portal extension stable enough for people outside the team.' },
  ],
};

export const contact = {
  label: 'Contact',
  title: 'Let’s cross paths.',
  body: 'Collaboration, interviews, hiring, feedback. One address reaches the whole team.',
  email: 'g@gearservicevanguard.com',
  github: { label: 'g-gearservice', href: 'https://github.com/g-gearservice' },
};

/**
 * The 1v5.dev launcher's shelf. One entry per tile, in shelf order. `index.html` carries the same list as real
 * <a> / <li> elements (the no-JavaScript, no-WebGL and screen-reader view); tests/launcher.test.mjs keeps the two in
 * step and checks that every live path is actually served by this build.
 *
 * To add a game: host it (a sub-path of this repo, see README "Hosting"), add an entry here with `href`, add the
 * matching <li> to index.html, and give it a `prop` the scene knows (src/launcher/scene.ts, `buildProp`).
 */

export type Prop = 'orb' | 'card' | 'stall' | 'disc';

export interface Game {
  /** Stable id; also the DOM `data-game` attribute on the tile. */
  id: string;
  title: string;
  /** Short genre line under the title. */
  kind: string;
  /** One or two sentences. */
  pitch: string;
  /** Served path on 1v5.dev, trailing slash. Absent means a workshop (locked) tile with no link. */
  href?: string;
  /** Input line shown on the memory card panel. */
  controls: string;
  /** Engine / stack, shown small. */
  tech: string;
  /** The play button's label when it is not "Play" (Closing Time's page is a download). */
  cta?: string;
  /** localStorage keys whose presence means "save data found" on this origin. */
  saveKeys?: string[];
  /** Which 3D prop stands on this game's pedestal. */
  prop: Prop;
  /** Accent colour for the prop, the tile gel and the bloom tint (CSS hex). */
  accent: string;
}

export const GAMES: Game[] = [
  {
    id: 'orbwalk',
    title: 'Orbwalk Rogue',
    kind: 'ADC kiting roguelike',
    pitch: 'Right-click to move, attack between steps. Move before the release and the shot cancels; that is the whole skill. Waves, a draft, permadeath.',
    href: '/orbwalk/',
    controls: 'Mouse + keyboard · desktop',
    tech: 'React · Canvas · 120 Hz sim',
    saveKeys: ['orbwalk-rogue-account', 'orbwalk-rogue-best', 'orbwalk-rogue-progress'],
    prop: 'orb',
    accent: '#7ff5d0',
  },
  {
    id: 'arcana-pets',
    title: 'Arcana Pets',
    kind: 'Tarot autobattler',
    pitch: 'A Super Auto Pets-style autobattler dealt from all 78 tarot cards. Every ability is a reading of its card, and a card laid in the back half of your spread is read reversed.',
    href: '/arcana-pets/',
    controls: 'Mouse or touch',
    tech: 'PixiJS · GLSL foil shaders',
    saveKeys: ['arcana-pets:run:v3'],
    prop: 'card',
    accent: '#c9a7ff',
  },
  {
    id: 'closing-time',
    title: 'Closing Time',
    kind: 'Night-market extraction shooter',
    pitch: 'The night market is shutting. Slip into the stalls and back alleys, read who is watching, take what is worth taking and get out before the shutters come down.',
    href: '/closing-time/',
    controls: 'Mouse + keyboard · Windows',
    tech: 'Godot 4.7 · Windows download',
    cta: 'Download',
    prop: 'stall',
    accent: '#ff7eb6',
  },
  {
    id: 'rally-jolt',
    title: 'Rally Jolt',
    kind: 'Pixel rally prototype',
    pitch: 'A rally stage in chunky 3D pixels: three crests, a jump and a water splash. Press T mid-slide to swap the new Jolt raycast car for the old handling model and feel the difference.',
    href: '/rally-jolt/',
    controls: 'Keyboard or gamepad',
    tech: 'Godot 4.7 · Jolt · web prototype',
    prop: 'disc',
    accent: '#f9c94a',
  },
  {
    id: 'dead-market',
    title: 'Dead Market',
    kind: 'Zombie extraction prototype',
    pitch: 'Raid a night market full of the dead before the four-minute timer runs out. They hunt by sight and by sound: sneak, throw a bottle, fill an eight-slot bag and get out.',
    href: '/dead-market/',
    controls: 'Mouse + keyboard',
    tech: 'Godot 4.7 · web prototype',
    prop: 'disc',
    accent: '#9be36b',
  },
  {
    id: 'orbwalk-pixel',
    title: 'Orbwalk Pixel',
    kind: 'Pixel kiting run',
    pitch: 'Orbwalk in 3D pixel art: eight waves, two elites and a boss in a four to six minute run. Right-click to move and attack; move during the windup and the shot cancels.',
    href: '/orbwalk-pixel/',
    controls: 'Mouse + keyboard',
    tech: 'Godot 4.7 · web prototype',
    prop: 'disc',
    accent: '#5ec8ff',
  },
  {
    id: 'late-shift',
    title: 'Late Shift Diorama',
    kind: 'Liminal walk-around',
    pitch: 'An empty office after hours, seen as a dollhouse cutaway: a night guard, a torch and five screens still on. Nothing chases you; the wrongness is in the small things.',
    href: '/late-shift/',
    controls: 'Keyboard + mouse',
    tech: 'Godot 4.7 · web prototype',
    prop: 'disc',
    accent: '#8fa8ff',
  },
  {
    id: 'arcana-tactics',
    title: 'Arcana Tactics',
    kind: 'Tarot tactics roguelike',
    pitch: 'Three heroes cross four battles on floating islands, and every action is a major-arcana card. Foes show exactly what they will do next turn; the cards are how you bend it.',
    href: '/arcana-tactics/',
    controls: 'Mouse + keyboard',
    tech: 'Godot 4.7 · web prototype',
    prop: 'disc',
    accent: '#ffb86b',
  },
  {
    id: 'tiffin-run',
    title: 'Tiffin Run',
    kind: 'Scooter delivery arcade',
    pitch: 'Deliver lunch tins by scooter through a packed market against the clock. Lean, drift and hop past the stalls and the crowd; the riding is the fun.',
    href: '/tiffin-run/',
    controls: 'Keyboard or gamepad',
    tech: 'Godot 4.7 · Jolt · web prototype',
    prop: 'disc',
    accent: '#ff6b6b',
  },
];

export const LIVE_GAMES = GAMES.filter(g => g.href);

// Physical data for every body shown.
//
// Sources
//   radii        IAU WGCCRE 2015 report (Archinal et al. 2018), equatorial / polar, km
//   masses       NASA GSFC planetary & satellite fact sheets (2024 revision); Charon's from its GM,
//                105.88 km³/s² (Brozović et al. 2015)
//   periods      NASA GSFC fact sheets; Saturn's rotation from ring seismology (Mankovich et al. 2019)
//   obliquities  NASA GSFC fact sheets (angle between spin axis and orbit normal)
//   aKm          moons' mean orbital radius (NASA GSFC); used only to lay out the overview
//
// Orbital motion and spin orientation are NOT stored here: they come from js/astro/ephemeris.js.
// `photometry: 'lunar'` marks dark airless regolith surfaces (lunar–Lambert law, see shaders.js).
// `shape` is [equatorial, equatorial, polar] radii, or the three semi-axes for the irregular moons
// (longest axis pointing at the parent planet).

const ALL_BODIES = [
  {
    name: 'Sun', type: 'Star · G2V', parent: null, color: '#ffd68a',
    shape: [695700, 695700, 695700], massKg: 1.9885e30,
    rotationH: 609.12, rotationNote: 'equator', polarRotationD: 35,
    representative: 'sunspots and faculae are not shown',
    desc: 'An ordinary middle-aged star, 4.6 billion years old, holding 99.86% of the Solar System’s mass. Its light takes 8 min 20 s to reach Earth.',
  },
  {
    name: 'Mercury', type: 'Terrestrial planet', parent: 'Sun', color: '#9a8f86', photometry: 'lunar',
    shape: [2440.53, 2440.53, 2438.26], massKg: 3.3011e23,
    periodD: 87.969, rotationH: 1407.6, solarDayH: 4222.6, obliquity: 0.034,
    tex: { map: 'mercury.jpg', hires: 'mercury_4k.jpg', tint: '#ffefdf' },
    desc: 'The smallest planet, and the closest to the Sun. It spins exactly three times for every two orbits, so one solar day there lasts two Mercury years.',
  },
  {
    name: 'Venus', type: 'Terrestrial planet', parent: 'Sun', color: '#d9b98a',
    shape: [6051.8, 6051.8, 6051.8], massKg: 4.8675e24,
    periodD: 224.701, rotationH: -5832.6, solarDayH: -2802.0, obliquity: 177.36,
    tex: { map: 'venus.jpg' }, representative: 'the cloud pattern is a snapshot, but it circles the planet every 4.2 days, as the real cloud tops do',
    // the cloud tops super-rotate: ~100 m/s at the equator, 60× faster than the surface turns
    cloudTopPeriodD: 4.2,
    desc: 'What you see is its permanent cloud deck of sulfuric acid. Beneath it the surface bakes at 464 °C under 92 bar of carbon dioxide. It spins backwards, more slowly than it orbits.',
  },
  {
    name: 'Earth', type: 'Terrestrial planet', parent: 'Sun', color: '#5f8fd0',
    shape: [6378.137, 6378.137, 6356.752], massKg: 5.9722e24,
    periodD: 365.256, rotationH: 23.9345, solarDayH: 24.0, obliquity: 23.44,
    // {MM}: one map per month (snow, vegetation and sea ice follow the seasons)
    tex: { map: 'earth_{MM}.jpg', hires: 'earth_{MM}_4k.jpg', night: 'earth_night.jpg', clouds: 'earth_clouds.jpg', rough: 'earth_rough_{MM}.jpg' },
    representative: 'the clouds are a snapshot, not the weather on this date',
    // tauZenith: vertical optical depth for the sRGB channels (610, 550, 465 nm): Rayleigh scattering
    // (Hansen & Travis 1974) plus a typical clear-sky aerosol load, τ(550 nm) = 0.1 with Ångström
    // exponent 1.3. It dims and reddens sunlight near the terminator.
    atmosphere: { color: [0.32, 0.55, 1.0], heightKm: 80, refractsUmbra: true, tauZenith: [0.151, 0.197, 0.318] },
    desc: 'The only world known to host life. Its seasons come from its 23.4° tilt, not from its distance to the Sun: the northern summer falls near aphelion, when Earth is farthest from the Sun.',
  },
  {
    name: 'Moon', type: 'Moon of Earth', parent: 'Earth', color: '#bfbcb6', photometry: 'lunar',
    shape: [1737.4, 1737.4, 1737.4], massKg: 7.346e22,
    periodD: 27.3217, aKm: 384400, synodicD: 29.5306, obliquity: 6.68, synchronous: true,
    tex: { map: 'moon.jpg', hires: 'moon_4k.jpg' },
    desc: 'Tidally locked, it always shows Earth the same face. It probably formed from debris thrown out when a Mars-sized body hit the young Earth, and it drifts 3.8 cm farther away every year.',
  },
  {
    name: 'Mars', type: 'Terrestrial planet', parent: 'Sun', color: '#c1502a',
    shape: [3396.19, 3396.19, 3376.20], massKg: 6.4171e23,
    periodD: 686.980, rotationH: 24.6229, solarDayH: 24.6597, obliquity: 25.19,
    tex: { map: 'mars.jpg', hires: 'mars_4k.jpg' },
    desc: 'A cold desert with the tallest volcano in the Solar System, Olympus Mons (about 22 km high), and Valles Marineris, a canyon system as long as the United States is wide.',
  },
  {
    name: 'Phobos', type: 'Moon of Mars', parent: 'Mars', color: '#a39486', photometry: 'lunar',
    shape: [13.0, 11.4, 9.1], massKg: 1.0659e16, periodD: 0.31891, aKm: 9376, synchronous: true,
    tex: { map: 'phobos.jpg' },
    desc: 'Orbits faster than Mars spins, so from the surface it rises in the west. Tides drag it inward by about 1.8 m per century; in 30–50 million years it should break apart into a ring.',
  },
  {
    name: 'Deimos', type: 'Moon of Mars', parent: 'Mars', color: '#a39486', photometry: 'lunar',
    shape: [7.8, 6.0, 5.1], massKg: 1.4762e15, periodD: 1.26244, aKm: 23463, synchronous: true,
    tex: { map: 'deimos.jpg', tint: '#ffeede' },
    desc: 'A 12 km lump of dark rock. Whether Mars’s two moons are captured asteroids or debris from a giant impact is still debated; JAXA’s MMX mission is going there to find out.',
  },
  {
    name: 'Jupiter', type: 'Gas giant', parent: 'Sun', color: '#d6b48a',
    shape: [71492, 71492, 66854], massKg: 1.89819e27,
    periodD: 4332.589, rotationH: 9.9250, solarDayH: 9.9259, obliquity: 3.13,
    tex: { map: 'jupiter.jpg' }, representative: 'cloud bands drift, so the pattern shown is a snapshot',
    desc: 'More than twice as massive as all the other planets combined. The Great Red Spot, a storm wider than Earth, has been watched continuously since 1831.',
  },
  {
    name: 'Io', type: 'Moon of Jupiter', parent: 'Jupiter', color: '#d8c86a', photometry: 'lunar',
    shape: [1821.6, 1821.6, 1821.6], massKg: 8.9319e22, periodD: 1.769138, aKm: 421800, synchronous: true,
    tex: { map: 'io.jpg' },
    desc: 'The most volcanically active world known. Its 1:2:4 orbital resonance with Europa and Ganymede keeps its orbit slightly eccentric, and the flexing tides heat its interior.',
  },
  {
    name: 'Europa', type: 'Moon of Jupiter', parent: 'Jupiter', color: '#cfc4b0',
    shape: [1560.8, 1560.8, 1560.8], massKg: 4.7998e22, periodD: 3.551181, aKm: 671100, synchronous: true,
    tex: { map: 'europa.jpg', tint: '#f4ece0' },
    desc: 'An ice shell over a salty ocean holding roughly twice the water of all Earth’s oceans. It is one of the most promising places to search for life beyond Earth.',
  },
  {
    name: 'Ganymede', type: 'Moon of Jupiter', parent: 'Jupiter', color: '#a89a86', photometry: 'lunar',
    shape: [2634.1, 2634.1, 2634.1], massKg: 1.4819e23, periodD: 7.154553, aKm: 1070400, synchronous: true,
    tex: { map: 'ganymede.jpg' },
    desc: 'The largest moon in the Solar System, wider than the planet Mercury, and the only moon known to generate its own magnetic field.',
  },
  {
    name: 'Callisto', type: 'Moon of Jupiter', parent: 'Jupiter', color: '#8b7f70', photometry: 'lunar',
    shape: [2410.3, 2410.3, 2410.3], massKg: 1.0759e23, periodD: 16.689017, aKm: 1882700, synchronous: true,
    tex: { map: 'callisto.jpg', tint: '#e2d6c6' },
    desc: 'One of the most heavily cratered surfaces known. It has barely changed in about four billion years, a record of the early Solar System’s bombardment.',
  },
  {
    name: 'Saturn', type: 'Gas giant', parent: 'Sun', color: '#e0c9a0',
    shape: [60268, 60268, 54364], massKg: 5.6834e26,
    periodD: 10759.22, rotationH: 10.561, solarDayH: 10.562, obliquity: 26.73,
    rotationNote: 'from ring seismology',
    tex: { map: 'saturn.jpg' }, representative: 'the cloud bands as Hubble saw them in August 2025; they drift and change with the seasons',
    rings: {
      tex: 'saturn_rings.png', innerKm: 70426, outerKm: 141127,
      // The map's opacity is artistic; it is rescaled region by region to these mean normal optical
      // depths (Colwell et al. 2009, "The Structure of Saturn's Rings", in Saturn from
      // Cassini–Huygens), keeping its fine structure: [from km, to km, mean τ]
      opticalDepth: [[74490, 91980, 0.1], [91980, 99000, 1.5], [99000, 117580, 3.0], [117580, 122170, 0.12], [122170, 136780, 0.6]],
    },
    desc: 'Its mean density is lower than water’s. The main rings, almost pure water ice, span 280,000 km but are mostly only tens of metres thick.',
  },
  {
    name: 'Mimas', type: 'Moon of Saturn', parent: 'Saturn', color: '#bdb9b2',
    shape: [207.8, 196.7, 190.6], massKg: 3.7493e19, periodD: 0.942421813, aKm: 185539, synchronous: true,
    tex: { map: 'mimas.jpg', tint: '#f2efea' },
    desc: 'The crater Herschel, 130 km across, a third of Mimas’s own width, gives it the look of the Death Star. Locked in a resonance with Tethys, it runs up to 44° ahead of and behind its average place along its orbit, over a 71-year cycle. A slight wobble in its spin suggests a young ocean beneath the ice.',
  },
  {
    name: 'Enceladus', type: 'Moon of Saturn', parent: 'Saturn', color: '#e4e7ea',
    shape: [256.6, 251.4, 248.3], massKg: 1.08022e20, periodD: 1.370217855, aKm: 238037, synchronous: true,
    tex: { map: 'enceladus.jpg', tint: '#fbfcfd' },
    desc: 'Geysers along the “tiger stripes” at its south pole spray water from an ocean under the ice into space, feeding Saturn’s E ring. Coated in fresh frost, it reflects almost all the sunlight that reaches it, more than any other large body in the Solar System.',
  },
  {
    name: 'Tethys', type: 'Moon of Saturn', parent: 'Saturn', color: '#d4d0c7',
    shape: [538.4, 528.3, 526.3], massKg: 6.17449e20, periodD: 1.88780216, aKm: 294672, synchronous: true,
    tex: { map: 'tethys.jpg', tint: '#f6f3ec' },
    desc: 'Almost pure water ice. The crater Odysseus spans two-fifths of its width, and the canyon Ithaca Chasma runs three-quarters of the way around it. It shares its orbit with two small moons, Telesto and Calypso, which keep 60° ahead of and behind it.',
  },
  {
    name: 'Dione', type: 'Moon of Saturn', parent: 'Saturn', color: '#cecbc3',
    shape: [563.4, 561.3, 559.6], massKg: 1.095452e21, periodD: 2.736914742, aKm: 377415, synchronous: true,
    tex: { map: 'dione.jpg', tint: '#f4f2ec' },
    desc: 'Bright cliffs of ice hundreds of kilometres long streak its darker trailing side. Every orbit of Dione takes two of Enceladus: this resonance keeps Enceladus’s orbit slightly oval, and the tides that result keep its ocean from freezing.',
  },
  {
    name: 'Rhea', type: 'Moon of Saturn', parent: 'Saturn', color: '#c8c3b9',
    shape: [765.0, 763.1, 762.4], massKg: 2.306518e21, periodD: 4.517500436, aKm: 527068, synchronous: true,
    tex: { map: 'rhea.jpg', tint: '#f3f0e8' },
    desc: 'Saturn’s second-largest moon: an old, heavily cratered ball of ice and some rock. Cassini found a faint atmosphere of oxygen and carbon dioxide around it, knocked off its ice by particles from Saturn’s magnetosphere.',
  },
  {
    name: 'Titan', type: 'Moon of Saturn', parent: 'Saturn', color: '#d2a35c',
    shape: [2574.7, 2574.7, 2574.7], massKg: 1.3452e23, periodD: 15.945421, aKm: 1221870, synchronous: true,
    tex: { tint: '#d9a85e' },
    desc: 'The only moon with a thick atmosphere, 1.5 bar of nitrogen. In visible light its orange haze hides everything, including rivers, lakes and seas of liquid methane. NASA’s Dragonfly rotorcraft is due to arrive in 2034.',
  },
  {
    name: 'Iapetus', type: 'Moon of Saturn', parent: 'Saturn', color: '#9a8a76',
    shape: [745.7, 745.7, 712.1], massKg: 1.805635e21, periodD: 79.3301825, aKm: 3560854, synchronous: true,
    tex: { map: 'iapetus.jpg', tint: '#fbf6ee' },
    desc: 'Two-toned: the side that faces forward along its orbit is as dark as coal, the other as bright as snow. A ridge up to 20 km high runs around its equator like a seam. Its orbit is tilted 15° to Saturn’s rings, which it alone of the large moons sees from well above and below.',
  },
  {
    name: 'Uranus', type: 'Ice giant', parent: 'Sun', color: '#9fd4dd',
    shape: [25559, 25559, 24973], massKg: 8.6810e25,
    periodD: 30688.5, rotationH: -17.24, solarDayH: -17.24, obliquity: 97.77,
    tex: { map: 'uranus.jpg' },
    rings: { procedural: 'uranus' },
    desc: 'It rolls around the Sun on its side, tilted 98°. Each pole gets about 42 years of continuous daylight and then 42 years of night. A giant impact is the usual explanation, but that is not settled.',
  },
  {
    name: 'Miranda', type: 'Moon of Uranus', parent: 'Uranus', color: '#b4b2ae', photometry: 'lunar',
    shape: [240.4, 234.2, 232.9], massKg: 6.6e19, periodD: 1.413479, aKm: 129900, synchronous: true,
    tex: { map: 'miranda.jpg', tint: '#f4f3f1' }, representative: 'Voyager 2 mapped only the southern half in 1986, when the north was in polar night; the unmapped north is plain grey',
    desc: 'The smallest of Uranus’s five large moons, and the strangest: old cratered plains are broken by three huge ovals of ridges and grooves, the coronae, perhaps where warmer ice welled up from inside. The cliff Verona Rupes, 5 to 10 km high, is among the tallest known.',
  },
  {
    name: 'Ariel', type: 'Moon of Uranus', parent: 'Uranus', color: '#c3c2bf', photometry: 'lunar',
    shape: [581.1, 577.9, 577.7], massKg: 1.29e21, periodD: 2.520379, aKm: 190900, synchronous: true,
    tex: { map: 'ariel.jpg', tint: '#f3f3f2' }, representative: 'Voyager 2 mapped only the southern half in 1986, when the north was in polar night; the unmapped north is plain grey',
    desc: 'The brightest of Uranus’s moons, with the youngest surface: few large craters, and long fault valleys whose floors were later smoothed over by flows of icy material.',
  },
  {
    name: 'Umbriel', type: 'Moon of Uranus', parent: 'Uranus', color: '#8f8c88', photometry: 'lunar',
    shape: [584.7, 584.7, 584.7], massKg: 1.22e21, periodD: 4.144176, aKm: 266000, synchronous: true,
    tex: { map: 'umbriel.jpg', tint: '#f2f1ee' }, representative: 'Voyager 2 mapped only the southern half in 1986, when the north was in polar night; the unmapped north is plain grey',
    desc: 'The darkest of the five, reflecting half as much light as Ariel, and old, cratered all over. Its one conspicuous mark is a bright ring on the floor of the crater Wunda, near its equator.',
  },
  {
    name: 'Titania', type: 'Moon of Uranus', parent: 'Uranus', color: '#b2aaa2', photometry: 'lunar',
    shape: [788.9, 788.9, 788.9], massKg: 3.42e21, periodD: 8.705867, aKm: 436300, synchronous: true,
    tex: { map: 'titania.jpg', tint: '#f4efe9' }, representative: 'Voyager 2 mapped only the southern half in 1986, when the north was in polar night; the unmapped north is plain grey',
    desc: 'Uranus’s largest moon, a little under half as wide as our Moon. Fault canyons up to 1,500 km long cut across it, probably cracked open as water inside it froze and expanded.',
  },
  {
    name: 'Oberon', type: 'Moon of Uranus', parent: 'Uranus', color: '#a69d95', photometry: 'lunar',
    shape: [761.4, 761.4, 761.4], massKg: 2.88e21, periodD: 13.463234, aKm: 583500, synchronous: true,
    tex: { map: 'oberon.jpg', tint: '#f3eee9' }, representative: 'Voyager 2 mapped only the southern half in 1986, when the north was in polar night; the unmapped north is plain grey, and blurred: only a few distant images covered it',
    desc: 'The outermost of Uranus’s large moons, and the second largest. Its old surface is crowded with craters, some floored with dark material, and a mountain about 11 km high stood out on its edge in Voyager’s images.',
  },
  {
    name: 'Neptune', type: 'Ice giant', parent: 'Sun', color: '#8dc6de',
    shape: [24764, 24764, 24341], massKg: 1.02413e26,
    periodD: 60182, rotationH: 16.11, solarDayH: 16.11, obliquity: 28.32,
    tex: { map: 'neptune.jpg' },
    desc: 'Its winds are the fastest measured on any planet, over 2,000 km/h. In 1846 it was found by mathematics: its position was predicted from its tiny pull on Uranus before anyone had seen it.',
  },
  {
    name: 'Triton', type: 'Moon of Neptune', parent: 'Neptune', color: '#c9b9aa',
    shape: [1352.6, 1352.6, 1352.6], massKg: 2.139e22, periodD: 5.876854, aKm: 354759, synchronous: true,
    tex: { map: 'triton.jpg', tint: '#f2e3d6' }, representative: 'Voyager 2 mapped only part of it in 1989, mostly the southern hemisphere, in colours outside the visible; the map shows it in grey, tinted with Triton’s overall colour, and the unmapped north in plain grey',
    desc: 'The only large moon that orbits backwards, against its planet’s spin: almost certainly a Kuiper Belt world that Neptune captured. Voyager 2 saw plumes of nitrogen rising 8 km above its frozen surface in 1989. Tides are drawing it slowly inward.',
  },
  {
    name: 'Pluto', type: 'Dwarf planet', parent: 'Sun', color: '#b8a795',
    shape: [1188.3, 1188.3, 1188.3], massKg: 1.303e22,
    periodD: 90560, rotationH: -153.29, solarDayH: -153.28, obliquity: 122.53,
    tex: { map: 'pluto.jpg' }, representative: 'south of ~30°S was in polar night during the 2015 flyby and is unmapped',
    desc: 'A Kuiper Belt dwarf planet with nitrogen-ice glaciers and a heart-shaped plain, revealed by New Horizons in 2015. It orbits the Sun twice for every three orbits of Neptune, which keeps the two from ever colliding.',
  },
  {
    name: 'Charon', type: 'Moon of Pluto', parent: 'Pluto', color: '#9f978e', photometry: 'lunar',
    shape: [606.0, 606.0, 606.0], massKg: 1.586e21, periodD: 6.3872273, aKm: 19596, synchronous: true,
    tex: { map: 'charon.jpg' }, representative: 'shown in grey; south of ~30°S was in polar night during the 2015 flyby and is unmapped',
    desc: 'Half as wide as Pluto and an eighth of its mass, so the two circle a point in the space between them, 2,100 km outside Pluto, every 6.4 days, each always turning the same face to the other. Its reddish north pole is stained by gas escaping from Pluto.',
  },
];

// This edition centres on these three; the rest of the Solar System is drawn only with Show →
// Other planets (Advanced; main.js shownBody)
export const CORE = new Set(['Sun', 'Earth', 'Moon']);
export const BODIES = ALL_BODIES;

export const BY_NAME = Object.fromEntries(BODIES.map(b => [b.name, b]));

// Which bodies can cast a shadow on which. The Sun is always the light source.
export const OCCLUDERS = {
  Earth: ['Moon'],
  Moon: ['Earth'],
  Mars: ['Phobos', 'Deimos'],
  Phobos: ['Mars'],
  Deimos: ['Mars'],
  Jupiter: ['Io', 'Europa', 'Ganymede', 'Callisto'],
  Io: ['Jupiter'], Europa: ['Jupiter'], Ganymede: ['Jupiter'], Callisto: ['Jupiter'],
  Saturn: ['Mimas', 'Enceladus', 'Tethys', 'Dione', 'Rhea', 'Titan', 'Iapetus'],
  Mimas: ['Saturn'], Enceladus: ['Saturn'], Tethys: ['Saturn'], Dione: ['Saturn'], Rhea: ['Saturn'], Titan: ['Saturn'], Iapetus: ['Saturn'],
  Uranus: ['Miranda', 'Ariel', 'Umbriel', 'Titania', 'Oberon'],
  Miranda: ['Uranus'], Ariel: ['Uranus'], Umbriel: ['Uranus'], Titania: ['Uranus'], Oberon: ['Uranus'],
  Neptune: ['Triton'],
  Triton: ['Neptune'],
  Pluto: ['Charon'],
  Charon: ['Pluto'],
};

// Uranus's narrow rings (French et al. 1991): radius km, width km, normal optical depth.
// They are very dark (albedo ~0.02), so they are barely visible in reflected sunlight, as in reality.
export const URANUS_RINGS = [
  [41837, 1.6, 0.3], [42234, 1.9, 0.5], [42571, 2.4, 0.3], [44718, 7.2, 0.4], [45661, 8.0, 0.2],
  [47176, 1.6, 0.2], [47627, 2.5, 1.5], [48300, 5.0, 0.5], [50024, 2.0, 0.1], [51149, 58, 1.2],
];

export function meanRadius(b) { return (b.shape[0] + b.shape[1] + b.shape[2]) / 3; }

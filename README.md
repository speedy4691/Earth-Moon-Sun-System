# Sun, Earth and Moon

An interactive 3D model of only the Sun, Earth and Moon, for teaching moon phases and eclipses.
Set any date between 12075 BC and AD 6030, change the speed, and slide between
true scale and a compressed overview.

Adapted from **[Your Solar System](https://yoursolarsystem.space/)** by Luca Janken
([source](https://github.com/LucaJanken/your-solar-system), MIT). This is an independent edit, not
made or endorsed by the original author.

## What is different from the original

- Only the Sun, Earth and Moon are shown. The other planets, their moons and the list of eclipses and transits are removed.
- It opens on the Sun, in the isometric view, with all of Earth’s orbit in the frame.
- In the overview the Moon is drawn at its true size relative to Earth. The Sun is still drawn far too small.
- Mouse: hold the scroll wheel to turn, left-drag to move sideways, right button does nothing
  (Shift + drag turns, for trackpads). Touch is unchanged.
- Buttons step the clock by one hour, day or calendar month.
- The pop-up descriptions of the bodies are switched off (`info` in `state`, `js/main.js`).
- The bright stars are drawn larger and the Milky Way brighter (`js/scene/stars.js`).
- The official constellation boundaries, the constellations' stick figures and their names are drawn on
  the sky, the boundaries on the Sun's path in gold. Each can be switched off under Show (the eye tab).
- In the overview, Earth's and the Moon's orbits are drawn more elliptical (`SPREAD` in `js/scene/scale.js`).
- A switch at the top shows the sky from Cape Town, Nairobi, Guangzhou (by the Tropic of Cancer), São Paulo (on the Tropic of Capricorn), Middlegate (Nevada), San Juan Island (Washington) or Sydalen (Norway, 68° N) over the whole screen, with a pin
  on the 3D Earth for the place, the planets in that sky, and 15° celestial and horizon grids and the ecliptic
  (`js/scene/sky.js`). The Show list changes with the view.
- Events to jump to (`js/astro/almanac.js`): in the sky from a city, the next (or, with time running backward, the last) sunrise, solar noon, sunset and solar midnight, and the same for the Moon; in space, the last and next Moon phases, lunar perigee and apogee, equinoxes, solstices, and Earth's perihelion and aphelion, and lunar, total solar and annular solar eclipses. The Sun, Moon and planets in the sky view are lifted by atmospheric refraction.
- The clock always shows local time: the switch to Scientific (UT, TT, ΔT, Julian Date) is removed.
- Standard views (Top, Bottom, Front, Back, Left, Right, Isometric; keys 1–7 as in SolidWorks; and North pole, 8, down Earth's spin axis) in a Views list over an axis indicator, with the ecliptic as the XY plane and X toward the March equinox, and an orthographic projection (O) to compare with the perspective one. The right mouse button rolls the view about the line of sight, and turning (wheel held, Shift + drag, one finger) is about the screen's own axes, so it stays natural after a roll (`js/scene/view.js`). The Space / From Earth switch sits by the Settings and Guide tabs.
- Earth's day side lit nearly evenly up to a sharp edge where the Sun rises or sets (as almanacs count it), instead of a photograph's gradual fall-off (`clearDay` in `js/scene/shaders.js`); a day/night line on the same edge (orange, off by default), equator (gold), tropics (dashed) and polar circles (dashed blue), toggled in the settings (`js/scene/bodies.js`).
- A Refraction switch: off, sunrise, sunset, the day/night edge and the sky use the geometric horizon and the Sun's centre. The polar circles and tropics are placed at geodetic latitude on the flattened Earth.
- Ticks on Earth's orbit for perihelion, aphelion, the equinoxes and the solstices, and on the Moon's for perigee, apogee and the ascending and descending nodes (A.N, D.N) (`js/scene/orbits.js`).
- A search (`/`, or the magnifier in From Earth) for stars, constellations and Messier objects (`js/data/messier.js`, from d3-celestial's messier.json), and Messier markers (Background, Advanced).
- Charts → Sea ice: the Arctic and the Antarctic from above, month by month (the monthly Earth maps), with each hemisphere's sea-ice extent through 2025 and 1980 from the NSIDC Sea Ice Index, Version 4 (G02135, doi:10.7265/a98x-0f50), via datahub.io/core/sea-ice-extent.
- The view from Earth zooms out to 200°: past 90° a fish-eye (cube map read out with a perspective-to-stereographic projection).
- Point phone (From Earth, on touch devices): the view follows the device (AbsoluteOrientationSensor, deviceorientationabsolute, or deviceorientation + webkitCompassHeading on iOS), corrected for magnetic declination, with Align on the Sun or Moon; and My location (geolocation).
- A Ground slider in the view from Earth (solid to see-through, the horizon line kept).
- A Clouds toggle (Show → On Earth): the clouds are one fixed picture, not live weather.
- Zenith over a day and Visible over a day (Show → View): cones around Earth's axis — the one the local vertical sweeps in a day, the circumpolar (never sets) and never-rises edges for the place, and all of the sky seen over a day with the horizon now (Show → Background, Advanced).
- Snapshot (Snap tab, K): a picture of the view, labels included, kept in a small draggable window for comparison.
- A Pin view (Views → Pin, P): the camera at the From Earth pin's foot, looking along its line, then riding with the Earth (Views → Ride with Earth, G).
- Lagrange points L1–L5 of the Sun–Earth and Earth–Moon pairs (Show → View), from the restricted three-body problem at the moment shown, drawn at the display scale.
- Names on the 3D Moon: seas, craters and mountains, and landing sites (`js/data/moon-features.js`; IAU names, positions approximate to about half a degree), more as you zoom in.
- City names on the 3D Earth: the largest city on each inhabited continent (UN World Urbanization Prospects 2025) and eight more chosen for the lessons (positions from Natural Earth, public domain; `js/data/cities.js`).
- Star names in the view from Earth, at three levels (major, named, ten brightest per constellation), from d3-celestial's starnames.json and stars.6.json (BSD; `js/data/star-names.js`).
- A Charts tab: Sunlight through the year, a globe coloured a month at a time by each latitude's average sunlight so far, with a profile of each latitude's running total (`js/ui/charts.js`).
- Sunlight on Earth (Space): hours of daylight, the shadow's length at noon, or sunlight per square metre now, each with a key.
- Views → Sun fixed (F): the view turns with the Sun, so stepping through the months shows the day/night line tilting with the seasons from the same angle.
- At the top of Show: Simple (everyday switches) or Advanced (all of them).
- A Leap days switch (the calendar is Gregorian for every date; off: 365-day years, drifting against the seasons); and Ctrl + Year steps of 1000 years for the precession of the equinoxes (far from today positions stay close, but clock times can be off by hours).
- In the view from Earth: sunrise and sunset points on the horizon at the solstices and equinoxes (with Face Sunrise / Face Sunset), day and month steps (by hand) locked to sunrise, sunset or solar noon with a trail of where the Sun was, the Sun's and the Moon's paths for the day (hours marked), the analemma, and the Moon at the same time over four weeks; solar eclipses drawn with true sizes and a darkening sky.
- No list of bodies: they are chosen by clicking them. The view switch sits over the time controls.
  In the view from Earth, clicking the Moon shows its phase.
- The wide view frames Earth's orbit instead of Neptune's.
- The star catalogue is stored as `data/stars.json` (base64) instead of `data/stars.bin`.
- The original's domain file, visitor counter, preview image and test suite are not included.

The orbital calculations are unchanged. Accuracy figures are in the Guide inside the app and in the
original project's README; they are the original author's.

## Running it

Plain HTML, CSS and JavaScript, with no build step. It must be served over HTTP:

    python3 -m http.server

Then open http://localhost:8000/.

## Where things are

- `js/data/bodies.js`: the bodies, their data and descriptions (`SHOWN` lists the ones displayed)
- `js/scene/scale.js`: how sizes and distances are compressed in the overview
- `js/astro/`: positions, and rotation
- `js/main.js`: camera views, controls, and the opening view (near the end)
- `index.html`: page layout and the Guide text

## Credits

- Original site and code: Luca Janken (MIT)
- [Astronomy Engine](https://github.com/cosinekitty/astronomy): Don Cross (MIT)
- [three.js](https://threejs.org) (MIT)
- Positions compared by the original author with JPL Horizons; rotation from IAU models; ΔT from USNO/IERS
- Stars: Yale Bright Star Catalogue, 5th ed. (via CDS)
- Constellation lines, star names and Messier objects: [d3-celestial](https://github.com/ofrohn/d3-celestial) (Olaf Frohn, BSD 3-clause; licence in `js/data/LICENSE-d3-celestial.txt`)
- City names: [Natural Earth](https://www.naturalearthdata.com/) populated places (public domain)
- Constellation boundaries: Delporte (1930) for the IAU, from Roman (1987, CDS VI/42) through Astronomy Engine's table
- Milky Way: NASA/GSFC Scientific Visualization Studio, [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851) (Hipparcos-2, Tycho-2, Gaia DR2: ESA/Gaia/DPAC)
- Earth: NASA Blue Marble Next Generation (Reto Stöckli, NASA Earth Observatory), with sea ice from the NSIDC Sea Ice Index (G02135, version 4)
- Earth's clouds and night lights: [Solar System Scope](https://www.solarsystemscope.com/textures/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), used unchanged from the original site
- Moon: NASA Scientific Visualization Studio [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) (LRO/LROC, Ernie Wright)
- Fonts: EB Garamond (Georg Duffner) and IBM Plex Mono (IBM), SIL Open Font License

## License

The code is under the [MIT License](LICENSE), copyright Luca Janken. Libraries, fonts, images and data
keep their own licences, listed above. Licence texts: `vendor/three.LICENSE.txt`, the header of
`vendor/astronomy.min.js`, and `fonts/OFL-*.txt` and `js/data/LICENSE-d3-celestial.txt`.

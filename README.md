# Emberfall Isle

A free-roam 3D brawler built with three.js. The hero and the villagers are golemfolk built in code
on the hidden bones of [Quaternius](https://quaternius.com)' Ultimate Modular Men & Women (CC0); the
bandits and Warlord Vex are those people as they are. The ember-brutes,
colossi, horses and birds come from the [threejs.org examples](https://threejs.org/examples/).
Every character is a `SkeletonUtils.clone()` of a loaded glTF.

## Run it

ES modules need a web server, so opening the file directly won't work:

```sh
npm run dev          # no npm install needed: it's a zero-dependency Node server
```

It opens http://localhost:5173 (or the next free port). Set `PORT=xxxx` to pick a port, and
`NO_OPEN=1` to stop it opening the browser. `./play.sh` (Python) still works too.
Everything is vendored, so it runs offline.

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| WASD | Move | Mouse | Look (the camera stays close behind the hero) |
| Left click | 3-hit weapon combo | Hold left click | Charge a spin attack, release to unleash |
| Q | Dash (dodges damage; time it for a perfect dodge) | Shift | Sprint |
| Space | Jump; leap while climbing; glider in mid-air | Space + A/D or S while locked on | Side hop / backflip (perfect dodge) |
| E | Talk, loot, ride or dismount a horse | E at a fire | Cook |
| Hold C | Quick-select weapon (tap to cycle) | Hold Z | Quick-select food to eat |
| Tab / I / B | Inventory: weapons, armor, materials, food, key items | R | Drink a potion |
| X | Drop weapon | T / middle click | Lock on to an enemy |
| F | Ultrahand on/off | M | World map |
| G / V | Dance / wave | | |

With **Ultrahand** on: left click lifts the prop under the crosshair, the wheel pushes or pulls it,
right click turns it (Shift + right click tips it over), and left click lets go. Hold it against
another prop until the green blob appears, then press **E** to glue them together, or press **X**
to pull a contraption apart.

### On a phone or tablet

Touch controls switch on by themselves on touch screens (add `?touch` to the URL to try them on a desktop). Play in landscape.

- **Left thumb:** drag anywhere on the left side of the screen to move (a stick appears where you touch).
- **Right thumb:** drag on the rest of the screen to look around.
- **Buttons (bottom right):** ⚔️ attack (hold to charge a spin) · ⤒ jump, climb-leap and glide · 💨 dash · ✋ talk, loot, ride and glue · 🏃 sprint (hold).
- **Top row:** 🟩 Ultrahand · 🗡️ weapons and 🍎 food (tap for the next one, or hold and slide sideways to pick) · 🧪 potion · 🎯 lock on · ✂️ unglue (while holding something) · 🎒 inventory · 🗺️ map · ⏸ pause.

## What's in it

- Procedural island terrain from ImprovedNoise, as in `webgl_geometry_terrain`. It has mountain
  ranges, snow caps, lakes and beaches, and a grass texture from the examples. The Sky shader
  (with clouds) and the Water shader are three.js addons.
- Weapons: branches, swords, spears, a cleaver, the burning Ember Blade, the freezing Frostfang Spear
  and Vex's Warblade. They drop from enemies, sit in chests and lie around the isle, and they wear
  out and break. You carry up to 5. Lock-on targeting, projectile deflecting, and a perfect dodge
  (dash just as an attack lands) that slows time for a Flurry Rush.
- **Ultrahand** (cannon-es physics), with glue: press F and the camera moves over your shoulder. Lift crates, planks,
  logs, stone slabs and boulders, carry them, turn them and let go. Swing one and release to throw it.
  - **Building:** you can stand on props, so you can stack crates to climb and lay planks as bridges.
  - **Water:** wood floats and stone sinks, so a floating plank or log lets you cross deep water.
  - **Combat:** anything moving fast hurts enemies it hits, so drop boulders on a camp from above.
  - **Where to find props:** there's a builder's yard just outside Oakvale. There are also crates at
    every village and camp, boulders above the camps and on the peaks, logs in the woods and
    driftwood on the shores.
  - **Performance:** only props near you are simulated, on a heightfield patch of the terrain that
    follows you. Trees, rocks and buildings in that patch become static colliders.
- **Armor** (head, body and legs), with a TotK-style inventory:
  - **The six sets:** Wayfarer's (you start in it), Climber's, Frostfur, Emberguard, Ironclad and Relic.
  - **What armor gives you:** each piece adds defense. Some pieces have an effect: climb up, cold
    resistance, heat resistance or attack up.
  - **Set bonuses:** wearing all three pieces of a set gives a bonus: cheaper sprinting, cheaper
    climbing leaps, faster movement in snow, half damage from fire, no knockback, or +20% attack.
  - **Where to get it:** each village merchant sells one set and upgrades worn pieces (up to ★4).
    Chests can hold armor, and each colossus gives you a Relic piece.
  - **How it looks:** the hero's look changes with the gear: helmets, a re-dyed velvet tunic,
    pauldrons and boots.
- **Inventory:** Tab opens a full-screen inventory with five tabs and a live view of the hero,
  which shows the gear you're wearing. Holding C or Z opens a quick-select strip instead of a
  hotbar, and the game pauses while you choose.
- **Stamina wheel:** a stamina wheel appears beside the hero while you use stamina. It turns
  yellow when low and flashes red when you're exhausted.
- **Combat:**
  - Hold the attack to charge a spin attack.
  - When locked on, side hop or backflip. Both count as perfect dodges.
  - Enemies flash a glint just before they attack.
- Exploration:
  - **Skyview towers:** 5 of them. Activating one reveals the surrounding map, and you can use it to
    launch high into the sky and glide. The map starts covered by fog of war.
  - **Caves:** 5 hidden in hillsides, each a crystal-lit chamber with enemies, a chest, a rare weapon
    and mushrooms.
  - **Shrine trials:** the shrines are now puzzles. Two are Trials of Memory (strike the runes in the
    order they light up) and one is a Trial of Strength (survive two waves of guardians).
  - **Colossi:** 4 giant mini-bosses (Frostback, Dune, Mire and Magma). Their ground-pound shockwaves
    can be jumped over, and they throw boulders. Each one gives +10 max health, a weapon and loot.
- Survival and cooking: the tundra, high peaks and desert nights are freezing; the desert by day
  and the Cinderwaste are scorching. Unprotected, you take damage. Gather apples, Ember Peppers,
  Frost Mint, Glowcaps, truffles and Sunfruit (bandits drop raw meat) and cook up to 4 at any fire
  for meals that heal and grant Spicy (cold resistance), Chilly (heat resistance), Enduring or
  Mighty effects. Standing near a fire also keeps you warm.
- Climbing and a paraglider: steep slopes can be climbed at a stamina cost (run out and you slide),
  and the paraglider (canopy cut from SheenChair velvet) lets you glide down from any height.
  Fires and lava vents create updrafts. Long falls without it hurt.
- 6 biomes, each with its own ground, plants, fog and weather, and a banner when you enter:
  Greenvale Meadows, Sunscar Dunes (cacti, sandstone mesas, blowing sand), Blackmarsh Fen (bog
  pools, willows, glowcap mushrooms that light up at night, fireflies), Frostfang Tundra (snowy
  pines, ice crystals, snowfall), Emberwood (autumn trees, falling leaves) and Cinderwaste
  (ash fields, obsidian spires, lava vents, drifting embers).
- A day/night cycle with stars and flickering firelight. More bandit patrols come out at night.
- 4 villages with houses, wells, market stalls, elders, merchants and wandering villagers. Everyone is
  golemfolk, the hero's own kind: `makeFolk()` builds each one from a random body (pot, bell, barrel,
  column, round, block, stack), head, face (visor, eyes, three eyes, cyclops, grille, mask, lantern),
  arms, stone, glow colour, trim, size and keepsake (moss, flowers, mantle, scarf, antenna, fins,
  crest). Elders wear a mantle and a gold halo, and merchants carry a pack.
- 6 bandit camps to liberate, scaling in difficulty.
- **Warlord Vex**, the boss of the Iron Fortress. His attacks are projectile volleys, a charge,
  ground-slam shockwaves (jump over them) and calling in reinforcements.
- Enemies: masked Bandit Gunners with ember crossbows that strafe and shoot, and Ember Brutes
  (Xbot.glb) that telegraph a lunge.
- Rideable horses (Horse.glb). Run bandits over to trample them.
- Birds circling overhead (Flamingo, Parrot, Stork).
- 3 mountain-top shrines that give permanent damage buffs. There are also treasure chests, gold,
  XP and levels, and a merchant who sells upgrades.
- A minimap, world map, quest tracker and objective beacon.
- Hit-stop, screen shake and particles.
- Sound made entirely in the browser (js/audio.js, no audio files). An adaptive score plays sparse
  piano or flute phrases with long rests while you explore, with a different tune for each biome. There
  is a village waltz, night bells, drums and strings when you fight, a heavier boss theme, and music
  for caves and shrines. The golem hero chirps, Rotlings yelp and jabber, and golemfolk babble when they
  talk. Hits sound different for each weapon type. The ambience follows the biome, the time of day and
  where you are: birds, crickets, frogs, wind, shore water and fire crackle. Music and sound volumes
  are in the pause menu.
- Autosave to localStorage. Drinking from a village well heals you, saves the game and sets your
  respawn point.

## Licenses

- three.js and its addons: MIT (`lib/LICENSE-three.txt`)
- cannon-es 0.20.0 physics: MIT (`lib/LICENSE-cannon-es.txt`)
- People (`assets/models/people/`): Ultimate Modular Men & Ultimate Modular Women by Quaternius, CC0.
  They share one rig and 24 clips. Jump, glide, sit (riding) and dance are posed in code (`prepHuman`).
- X Bot: Mixamo. RobotExpressive (Tomás Laulhé, CC0) and Soldier (Mixamo) are still in `assets/models`
  but are no longer loaded.
- Hero's hood, relic arm and glider: velvet, wood and metal materials from SheenChair.glb (Wayfair LLC, CC BY 4.0)
- Horse, Flamingo, Parrot & Stork: mirada / ro.me. All are distributed in the three.js examples.

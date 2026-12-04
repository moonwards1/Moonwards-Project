# Ceres elevator catch track

A brake track at the counterweight of the Ceres space elevator, for catching nearly empty inbound freighters at relative speeds of a few km/s. Ceres' inclination leaves few return windows unless ships can be caught that fast; with a high-speed catch, flights from the Moon that meet Ceres as it crosses a node become usable. This is a working analysis: the Ceres design is in flux, and the figures below are for the case currently being tested.

## Reference case

- **Elevator:** 25,000 km long, mature CNT (42 GPa, 1,400 kg/m³, safety factor 2.5), anchored on the equator.
- **Freighter:** nearly empty, about 3 kt (possibly lighter; 2 kt is shown alongside).
- **Arrival:** a Moon→Ceres node-crossing flight meets the tether near the tip with **2.7 km/s of relative speed along the normal axis** (parallel to Ceres' spin pole).
- **Cadence:** at least 100 inbound freighters in a typical window, roughly one per elevator rotation.

The tip's speed and the outward pull there:

$$
\omega = \frac{2\pi}{P} \qquad v_\text{tip} = \omega\, r_\text{tip} \qquad a_\text{net} = \omega^2 r_\text{tip} - \frac{GM}{r_\text{tip}^2}
$$

- $P$ — Ceres' rotation period, 9.074 h (32,670 s)
- $\omega$ — Ceres' spin rate, $1.92\times10^{-4}$ rad/s
- $r_\text{tip}$ — tip distance from Ceres' centre: 470 + 25,000 = 25,470 km
- $GM$ — Ceres' gravitational parameter, 62.63 km³/s²
- $v_\text{tip}$ — the tip's speed: $1.92\times10^{-4}\times 2.547\times10^{7} \approx$ **4.90 km/s**
- $a_\text{net}$ — net outward acceleration at the tip: $0.942 - 0.0001 \approx$ **0.94 m/s²** (about 0.1 g)

Ceres' gravity hardly matters out here: escape speed at the tip is $\sqrt{2GM/r_\text{tip}} \approx 70$ m/s. An arriving ship travels on what is effectively a straight line at its approach speed $v_\infty$.

## The braking job

$$
E_k = \tfrac12 m v^2 \qquad p = m v \qquad d = \frac{v^2}{2a} \qquad t = \frac{v}{a} \qquad F = m a \qquad P_\text{peak} = F v
$$

- $m$ — freighter mass
- $v$ — relative speed to remove (2.7 km/s)
- $a$ — braking deceleration
- $E_k$ — kinetic energy to remove, $p$ — momentum handed to the elevator
- $d$, $t$, $F$ — braking distance, time and force
- $P_\text{peak}$ — power at the moment braking starts

| | 3 kt freighter | 2 kt freighter |
|---|---|---|
| Energy $E_k$ | 10.9 TJ (3.0 GWh) | 7.3 TJ (2.0 GWh) |
| Momentum $p$ | $8.1\times10^{9}$ kg·m/s | $5.4\times10^{9}$ kg·m/s |
| At 10 g | 37 km, 28 s, 294 MN, 794 GW peak | 37 km, 28 s, 196 MN, 530 GW peak |
| At 5 g | 74 km, 55 s, 147 MN, 397 GW peak | 74 km, 55 s, 98 MN, 265 GW peak |

Energy, force, momentum and power scale with ship mass; braking distance and time do not. Lighter freighters shrink the loads, not the track.

The force itself is not the hard part: 150–300 MN is a modest fraction of the tensions in an elevator sized for megatonne tip loads. The hard parts are first contact, power, and sway.

## Why a grapple line cannot do it

Snag-and-reel catching (a grapple line paid out through a brake, as on mobile catchers) has three ceilings, all set by the cable material.

**1. Contact shock, line along the path.** When a moving ship snags a stationary line, the line at the grapple must jump to the ship's speed at once. That sends a stress wave down the line whose size depends only on the material:

$$
\sigma_\text{shock} = \rho\, c\, v \quad\Rightarrow\quad v_\text{max} = \frac{\sigma_w}{\sqrt{E\rho}} = \varepsilon_w\, c \qquad c = \sqrt{E/\rho}
$$

- $\sigma_w$ — working stress (strength ÷ 2.5)
- $E$ — elastic modulus, $\rho$ — density
- $c$ — speed of the stress wave along the line
- $\varepsilon_w = \sigma_w/E$ — strain at working stress

**2. Contact shock, line across the path.** A line stretched across the ship's path does better, because the strain builds more gradually (Smith's critical velocity):

$$
v_\text{max,cross} = c\sqrt{2\varepsilon_w\sqrt{\varepsilon_w(1+\varepsilon_w)} - \varepsilon_w^2}
$$

**3. Paying the line out.** Line leaving a reel at speed $v$ needs tension $\mu v^2$ just to set its own material moving ($\mu$ = line mass per metre). The line can carry that only if

$$
v < v_c = \sqrt{\sigma_w/\rho}
$$

- $v_c$ — the material's characteristic speed

**Minimum line mass.** Braking force times braking distance equals the ship's energy, so the lightest possible brake line has mass $E_k/(\sigma_w/\rho)$, whatever deceleration is chosen.

Moduli assumed: 1 TPa for mature CNT, 0.6 TPa for early CNT, 72 GPa for silica.

| Material | Snag along line | Snag across line | Pay-out limit $v_c$ | Minimum line mass (3 kt at 2.7 km/s) |
|---|---|---|---|---|
| Mature CNT | ~450 m/s | ~1.7 km/s | 3.46 km/s | 0.9 kt |
| Early CNT | ~240 m/s | ~1.0 km/s | 2.23 km/s | 2.2 kt |
| Lunar silica | ~280 m/s | ~0.8 km/s | 1.25 km/s | 7.0 kt |

At 2.7 km/s, paying out uses $(2.7/3.46)^2 \approx 61\%$ of a mature CNT line's working strength before any braking, and no material survives the contact shock. Snag-and-reel suits mobile catchers at a few hundred m/s. A 2.7 km/s catch needs contact at near-zero relative speed.

## The track: a matched-speed sled on a linear brake

The catch is a linear motor track, the same machine as a mass driver run in reverse:

1. **Sprint.** A catch sled on the track accelerates at high g in the ship's direction of travel, timed so the ship comes alongside at a few m/s of relative speed. The sled is pure machinery; at 50 g it reaches 2.7 km/s in $d = v^2/2a = 2700^2/(2\times490) \approx 7.4$ km.
2. **Latch.** The ship latches on at low relative speed, so there is no contact shock.
3. **Brake.** The track's linear motors brake sled and ship together at a steady 5–10 g. The force passes through electromagnetic fields spread along the track, so no tension wave runs down a line.

Track length is the braking distance plus the sprint: about 45 km at 10 g, about 80 km at 5 g. The empty freighters are built for 10 g aerobraking, so the shorter track is plausible.

A catch-only track is a much smaller machine than a mass driver that releases loaded freighters. Releasing a 60 kt freighter at even 1 km/s is 30 TJ and $6\times10^{10}$ kg·m/s: three times the energy and seven times the kick of one 3 kt catch.

## Aiming for a normal catch

Split the ship's approach velocity into two parts:

- $v_\perp$ — the part along Ceres' spin pole
- $v_\parallel$ — the part in Ceres' equatorial plane

Every point on the tether moves in the equatorial plane at $\omega r$, at right angles to the tether. The relative motion at contact is purely normal when the contact point matches $v_\parallel$ in both speed and direction. Three conditions, three cheap levers:

1. **Speed** — meet the tether at the radius where its speed equals $v_\parallel$:

$$
r_\text{match} = \frac{v_\parallel}{\omega}
$$

   - $r_\text{match}$ — distance from Ceres' centre of the matching point

   Possible for any $v_\parallel$ between 0.09 km/s (anchor) and 4.90 km/s (tip).

2. **Direction** — the crossing point must lie 90° around from the direction of $v_\parallel$, on the side where the tether moves the same way. The ship sets where it crosses the plane by aiming its approach far out, for centimetres per second.

3. **Timing** — the tether must be at that point when the ship crosses. It comes round once per rotation, so the worst case is moving the arrival by about ±4.5 h:

$$
\Delta v \approx \frac{v_\infty\,\Delta t}{T}
$$

   - $\Delta t$ — arrival shift (at most about 4.5 h, 16,300 s)
   - $T$ — how far ahead the correction is made
   - $v_\infty$ — approach speed relative to Ceres

   *Example:* $v_\infty$ = 5.6 km/s, correction 60 days out: $5600 \times 16{,}300 / 5.18\times10^{6} \approx 18$ m/s at most. Choosing the release time at the Moon can probably absorb it.

Three conditions and three free choices: a solution always exists. The approach velocity itself is untouched; only where and when the ship crosses the plane is chosen.

**Precision.** Missing the ideal point leaves in-plane speed of

$$
\delta v \approx \omega\,\delta r \qquad \delta v \approx v_\parallel\,\delta\phi \qquad \delta v \approx \omega\, v_\parallel\,\delta t
$$

- $\delta r$ — radius error: 1 km costs about 0.19 m/s
- $\delta\phi$ — angular error around the circle: 1 km of miss at 20,000 km costs about 0.2 m/s
- $\delta t$ — timing error: about 0.94 m/s per second at tip speed

Position errors barely matter; timing is the demanding one, and a few m/s of miss is within what the ship's thrusters and the sled can absorb.

**Why a normal catch suits a track.** A track parallel to the spin pole keeps one direction in space all day: the pole does not turn as Ceres rotates, so the track only moves round the circle with the counterweight. There is no sideways load during braking, because the Coriolis acceleration $2\,\boldsymbol\omega\times\mathbf v$ is zero when the sled's motion $\mathbf v$ is parallel to Ceres' spin vector $\boldsymbol\omega$.

## Leftover in-plane speed at the counterweight

A track fixed at the counterweight moves at 4.90 km/s. Unless $v_\parallel$ equals that, some in-plane speed is left over:

$$
\delta v = v_\parallel - \omega r_\text{tip} \qquad v_\text{rel} = \sqrt{v_\perp^2 + \delta v^2} \qquad \tan\alpha = \frac{\delta v}{v_\perp} \qquad \frac{\Delta E}{E} \approx \left(\frac{\delta v}{v_\perp}\right)^2
$$

- $\delta v$ — leftover in-plane speed (along the tether's direction of motion)
- $v_\text{rel}$ — total speed the brake removes
- $\alpha$ — the track's tilt from the pole direction, toward or away from the tether's motion
- $\Delta E/E$ — extra braking energy relative to a purely normal catch

The track then needs one pivot axis, in the plane of the tether's motion and the pole, set slowly through the window. With in-plane motion, Coriolis returns but stays small: $2\omega\,\delta v$, about 0.35 m/s² for 0.9 km/s of leftover.

## Drift across a window (rough model)

A simplified heliocentric model: departures from Earth's position in a circular orbit, arrivals one Ceres rotation apart over about ±10 days around each node crossing, each departure date chosen for the lowest departure speed. The matching radius drifts as

$$
\Delta r = \frac{\Delta v_\parallel}{\omega} \approx 5.2\ \text{km per m/s of change in } v_\parallel
$$

| Window | $v_\parallel$ | $v_\perp$ | $r_\text{match}$ | Drift per rotation |
|---|---|---|---|---|
| Descending node | 4.92–5.16 km/s | 1.9–2.9 km/s | 25,560–26,910 km | 9–87 km, mean 26 |
| Ascending node | 5.28–5.51 km/s | 1.9–3.0 km/s | 27,410–28,640 km | mostly 2–77 km, mean 38 |

The reference flight (2.7 km/s normal near the tip) fits the descending-node case. In both windows the in-plane speed sits a little above tip speed, so no point on the tether matches it exactly, and a fixed track at the counterweight sees:

- **Descending node:** $\delta v$ = 0.02–0.26 km/s → tilt 0.6°–5°, extra energy under 1%.
- **Ascending node:** $\delta v$ ≈ 0.4–0.6 km/s → tilt about 11–12°, extra energy about 4%.

A fixed track at the counterweight with a slowly adjusted tilt therefore handles the whole window. Lengthening the elevator by about 650–1,400 km would centre the descending window on the tip; the cost of not doing so is a few degrees of tilt.

**Model caveats.** No lunar or Earth-flyby leg and no plane-change burns; Ceres' orbit pole used instead of its spin pole (about 4° apart); Ceres' gravity ignored at the tether. The cheapest transfers are near 180°, where the transfer plane is poorly defined: holding one transfer time across the window passes through that point and makes the radius jump thousands of km, so a real schedule picks each departure separately. Confirm with closely spaced flights in the Mission Planner, and run Mars→Ceres flights the same way.

## Why the track stays at the counterweight

Moving the track down the tether to the matching radius for each arrival is affordable in energy but costly in other ways.

**Energy roughly balances.** Above synchronous orbit, outward is downhill. In the frame rotating with Ceres, the energy per kilogram between two radii is

$$
\Delta U = \tfrac12\omega^2\left(r_1^2 - r_2^2\right) - GM\left(\frac{1}{r_2} - \frac{1}{r_1}\right)
$$

- $r_1$ — the tip, 25,470 km; $r_2$ — the lower station position (20,800 km in this example)
- $\Delta U$ — about **4.0 MJ/kg**

A 15 kt station spends $15\times10^{6}\times4.0\times10^{6} = 60$ TJ going down empty and recovers $18\times10^{6}\times4.0\times10^{6} = 72$ TJ coming up with a 3 kt ship. The extra 12 TJ is the freighter's own outward trip. With regenerative climbing the net cost is the round-trip losses.

**Tether loads are small.** Sideways push from climbing, $2M_s\,\omega\,v_c$, is about 1.7 MN for 15 kt at 290 m/s ($M_s$ — station mass, $v_c$ — climbing speed). Each leg moves about $M_s\,\omega\,\Delta(r^2) \approx 6\times10^{17}$ kg·m²/s of angular momentum, a few percent of what cargo traffic moves each rotation, and it averages out over the round trip.

**The real costs:**

- **Speed** — 9,350 km down and back in one rotation averages 290 m/s; 430 m/s or more once the catch and handoff take a few hours.
- **Wear** — about 1.4 million km of climbing per window over the same 4,700 km of tether (see TrackWearModel.md).
- **The kick to a bare tether.** At the counterweight the braking push goes into megatonnes of mass. Partway down there is only a tensioned tether, which can respond only by bending:

$$
u \approx \frac{F\,c}{2T} \qquad c = \sqrt{T/\lambda} \approx \sqrt{\sigma_w/\rho}
$$

- $u$ — sideways speed given to station and tether
- $T$ — tether tension at that height, $\lambda$ — tether mass per metre
- $c$ — speed of sideways waves along the tether, about 3.5 km/s for mature CNT at working stress

At 5 g ($F$ = 147 MN) that is 50–130 m/s and a 1–2° kink for tensions of 5 down to 2 GN, and both kinks then travel the whole structure. The strain they add is negligible, but the motion is far larger than the same catch causes at the counterweight.

## Track mass and energy handling

The key relation: **the energy each metre of track absorbs equals the braking force.**

$$
\frac{dE}{dx} = F \qquad\Rightarrow\qquad \int F\,dx = E_k
$$

- $E$ — energy absorbed by the track, $x$ — distance along it

At 5 g that is 147 MJ per metre; at 10 g, 294 MJ per metre. A longer, gentler track spreads the same total over more metres, so the absorber's minimum mass is $E_k/e$ whatever the length ($e$ — energy absorbed per kilogram):

| Where the energy goes | $e$ | Mass per 3 kt catch |
|---|---|---|
| Mature-CNT flywheels (recoverable) | ~3 MJ/kg | ~3.6 kt |
| Water boiled off and vented | ~2.6 MJ/kg | ~4.2 kt of water used |
| Water warmed by 80 K | 0.33 MJ/kg | ~33 kt |
| Aluminium heat sink warmed by 100 K | 0.09 MJ/kg | ~120 kt |

- **Spine.** Anchored at the end the ship brakes toward, the spine carries tension; the same relation gives $E_k/(\sigma_w/\rho) \approx$ 0.9 kt of mature CNT. Allow about double for stays.
- **Motor windings.** Light: a few millimetres of aluminium. At km/s speeds the voltage the moving sled induces in each winding dwarfs its resistive losses, so little energy turns to heat in the conductors.
- **Power electronics.** The main unknown. Peak power is 400–800 GW, but each section carries it only for the tens of milliseconds the sled spends over it, so pulse ratings apply.
- **Heat rejection**, if the energy ends up as heat: one catch per rotation is $2.65 \times 10.9$ TJ ≈ 29 TJ a day, about 0.34 GW average. A two-sided radiator at 400 K rejects $2\sigma T^4 \approx 2{,}900$ W/m², so about 0.12 km² of radiator.

Total, roughly **10–20 kt** with flywheels or venting, or 50–150 kt with sensible heat sinks.

**Vented steam as reaction mass.** Steam thrown out-of-plane opposite to the ship's motion at about 1 km/s carries $4.2\times10^{6} \times 1000 = 4.2\times10^{9}$ kg·m/s, about half the catch's normal momentum, cancelling half its sway kick.

## Structure

The track runs parallel to the spin pole, sticking out of the rotation plane on either side of the counterweight, about 45–85 km long including the sled's sprint. The ship arrives from one side; the sled starts on that side, sprints with the ship, and braking carries both toward the far end, where the spine is anchored. Afterwards the sled hauls the ship back to the counterweight.

The station sits in a 0.94 m/s² outward field (about 0.1 g) that pulls across the track, so the track is braced by tension stays down to the tether, like a yard on a mast, rather than built as a cantilever. The braking load runs along the track into the spine and the counterweight.

## Sway, and why it accumulates

A normal impulse at the tip tilts the plane the whole structure spins in. In the frame rotating with Ceres this shows as an out-of-plane oscillation with a period of about one rotation:

$$
\Delta L = r\,m\,v_\perp \qquad \theta \approx \frac{\Delta L}{M_\text{eff}\,r^2\,\omega} = \frac{u}{v_\text{tip}} \qquad A \approx \frac{u}{\omega} \qquad u = \frac{p}{M_\text{eff}}
$$

- $\Delta L$ — angular momentum one catch adds about Ceres' centre: $2.547\times10^{7}\times 8.1\times10^{9} \approx 2.1\times10^{17}$ kg·m²/s for 3 kt
- $M_\text{eff}$ — counterweight mass plus the tether's share of the inertia
- $u$ — sideways velocity given to the tip
- $\theta$ — tilt of the spin plane, $A$ — out-of-plane swing of the tip

Every catch in a node-crossing window is alike: same normal velocity, and in-plane matching puts every catch at about the same point in space. The tilts therefore **add**, wherever the station sits (partway down trims each one by about the radius ratio):

| $M_\text{eff}$ | Tilt per 3 kt catch | Swing per catch | After 150 catches |
|---|---|---|---|
| 2 Mt | 0.047° | ~21 km | — |
| 5 Mt | 0.019° | ~8 km | 2.8°, ~1,260 km swing |
| 10 Mt | 0.009° | ~4 km | 1.4°, ~630 km swing |

Each catch's tilt has to be handed to Ceres before the next catch. A tilted structure already presses sideways on its anchor; an anchor that can steer the tether's base sideways can use that to pass the angular momentum into Ceres' spin. Clearing one catch per rotation needs

$$
\tau \approx \frac{\Delta L}{P} = \frac{2.1\times10^{17}}{32{,}670} \approx 6.3\times10^{12}\ \text{N·m} \qquad F_\text{anchor} \approx \frac{\tau}{R} = \frac{6.3\times10^{12}}{4.7\times10^{5}} \approx 13\ \text{MN}
$$

- $\tau$ — torque needed, $R$ — the anchor's distance from Ceres' centre (470 km)
- $F_\text{anchor}$ — sideways force the anchor applies

13 MN is modest beside the tether's tension, and sideways waves take about two hours to run the tether's length, so a once-per-rotation correction is within reach, especially with sway-sensing climbers coordinating it. Catch sway is then a standing requirement for active damping at the anchor, not a per-catch nuisance.

**The sharp kick.** A 30–60 s push is effectively instantaneous for a 25,000 km tether, so each catch also launches a kink down the tether. Mounting the track on a heavy catch platform hung on a lateral leash from the counterweight would soften it: the platform takes the kick, and the leash passes it on over hours. The total tilt is unchanged.

**Full cancellation**, if sway limits the catch rate: as the track brakes the ship, throw an equal mass of Ceres ice the opposite way. That roughly doubles the energy per catch. Vented steam (above) does half the job for free.

## Open questions

- The counterweight's effective mass with parked empties, which sets tilt and swing per catch.
- The g limit for empty freighters: 10 g gives the 37 km braking length.
- Energy storage or dumping: flywheels, venting, or heat sinks.
- Pulse power electronics at hundreds of GW.
- Whether the drift and leftover in-plane speeds hold up in Mission Planner flights spaced one rotation apart, and for Mars→Ceres flights.
- Whether ascending-node windows justify a longer elevator.

# Aero Weather

A weather app with two looks:

- **Aero view** — glossy Frutiger Aero glass, water-bubble hours, a living sky (drifting clouds, a breathing sun, light ribbons, rain on the glass) and an original bright, glassy soundtrack.
- **Broadcast view** — a retro "Local on the 8s"-style TV loop with an old-CRT picture (blur, color bleed, scanlines, snow, rolling hum bar) and an original late-night jazz soundtrack.

Both soundtracks are original and generated live in the browser with the Web Audio API (no audio files).

**Live preview:** https://carlosz98.github.io/aero-weather/

## What's in it

- Next 24 hours, rain in the next 2 hours, 7-day forecast with temperature-colored bars, sun path
- What to wear, umbrella check, best time to go out, today vs. yesterday
- Commute check with subway line status
- UV, air quality and pollen, wind, rainfall, visibility and pressure, dew point, radar
- Hour-by-hour charts, outing planner, this day in history
- Notifications that match the look you have on
- Saved cities, weather alerts, °F/°C

## Status

The `docs/` folder is the design preview (sample data), published on GitHub Pages.
Next up: the real app in React + TypeScript + Vite with live data from [Open-Meteo](https://open-meteo.com/) (free, no key), installable as a PWA, then a native SwiftUI version for iOS.

## Stack

HTML, CSS, JavaScript, SVG, Web Audio API → React 19, TypeScript, Vite, PWA → SwiftUI

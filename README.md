# Hot Bag Hustle

Static browser game: run a delivery fleet on a **Buffalo, NY** street map. Merge car parts, hire drivers, assign side quests, watch GPS congestion, and risk police stops on alleys and speeding.

This repository is the **standalone private** game source (not PinVela).

## Public play link

https://hot-bag-hustle.vercel.app — that host may still be an **older** build. This repo’s Buffalo OSM r3 candidate is **not** claimed as live on Vercel yet; deploy is separate and currently blocked.

## Run locally

Serve this folder over HTTP (ES modules + map JSON need a server):

```bash
npx --yes serve -l 4173 .
# open http://localhost:4173
```

Add to iPhone home screen from Safari for the standalone look. Progress saves in the browser (`localStorage` key **`hbh2`**, with migration for older fields / economy versions). Service worker cache name for this build: **`hbh-v3-buffalo-r3`**.

## What’s in this build

- Top-down Buffalo OSM road graph; ambient/simulated congestion (not live traffic)
- Storefronts as **category sprites only** (location + type; **no business names**)
- Nearby traffic cars within ~3 blocks of hired drivers; city GPS (expand for citywide jam colors)
- Alleys as shortcuts; police can hide there; flee → escape / impound / total
- Side quests for mergeable parts; merge/install via Parts UI (`js/parts.mjs`)
- Economy numbers are game tuning, loosely Buffalo/NY-flavored
- **Blueprints / real-money unlocks:** placeholder only — **checkout disabled** (`storeEnabled: false`). No live payments.

## Map data (ODbL)

- Bundle: `data/buffalo-map.json`
- Provenance: `data/PROVENANCE.json`
- © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors — **ODbL 1.0**
- Do not ship raw OSM XML extracts with the game

## Tests

```bash
node --test tests/*.mjs
```

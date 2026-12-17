# Gasolineras

[![Test and deploy](https://github.com/eliasib13/tenerife-gas-prices/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/eliasib13/tenerife-gas-prices/actions/workflows/deploy.yml)

A mobile-first web app that shows current fuel prices at petrol stations in Spain on a map and in a list. The interface is in Spanish.

**Live app: <https://eliasib13.github.io/tenerife-gas-prices/>**

## Features

- **Areas:** choose any of the 60 areas (provinces and, in the Canary and Balearic Islands, islands) the price service offers, or "Automática" to let the app find your area from your location. The choice is saved with your other settings. If you never picked an area, the app starts in "Automática", from Tenerife; if you picked one, it keeps that area until you choose "Automática".
- **Price map:** every station selling the chosen fuel, with price pins coloured by price tier and the cheapest highlighted. Nearby pins are grouped, each group takes the colour of its cheapest station and shows how many stations it has and their lowest price, until the zoom level leaves enough clear space to show them separately.
- **Map styles:** switch between OpenStreetMap, CARTO Voyager and CARTO Positron (the CARTO styles need `VITE_CARTO_KEY`).
- **Sortable list:** nearest first or cheapest first. Without a location, the list is sorted by price.
- **Search:** filter by brand, street, locality, municipality or postal code, ignoring accents and case.
- **Nine fuels:** Gasolina 95, 95 Premium and 98, Gasóleo A and Premium, renewable diesel, GLP, GNC and AdBlue.
- **Station details:** prices, opening status and directions in Google Maps or Apple Maps.
- **Installable and offline-friendly:** after the first visit, the app opens offline with the last saved prices. Map tiles still need a connection.

## Getting started

Requires Node.js 22.22.2 or later in the 22.x line, 24.15.0 or later in the 24.x line, or 26+. CI uses Node 22.

```sh
npm ci
npm run dev
```

The optional `VITE_CARTO_KEY` variable enables the CARTO Voyager and Positron map styles. Put it in `.env.local` (see `.env.example`) for local builds, or in the `VITE_CARTO_KEY` Actions secret for deploys. Without it, only OpenStreetMap is offered. The key is embedded in the public bundle, so restrict it by domain in the CARTO dashboard.

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the tests once |
| `npm run test:watch` | Run the tests in watch mode |
| `npm run typecheck` | Type-check only |

The service worker is registered only in production builds, so use `build` and `preview` to try offline behaviour.

## How it works

The app is written in TypeScript with [Leaflet](https://leafletjs.com/), [leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) for grouped pins, and no UI framework, and built with Vite. It has no backend: the browser fetches prices directly from the Spanish government's API.

| Path | Purpose |
| --- | --- |
| `src/main.ts` | Entry point; supplies browser dependencies |
| `src/app.ts` | App controller; connects state, map and UI |
| `src/data/` | API client, response parsing, area list, island classification and the area index (`areaIndex.ts`, generated) |
| `src/domain/` | Pure logic: ranking, search, opening hours, distance, formatting |
| `src/state/` | Store, selectors, saved preferences, station cache and first-run area choice |
| `src/map/` | Leaflet map, price pins and pin grouping |
| `src/ui/` | UI components (including the area picker) and Spanish strings |
| `src/geo/` | Geolocation and automatic area detection (`detectArea.ts`) |
| `scripts/` | `build-area-index.mjs`, which regenerates `src/data/areaIndex.ts` |
| `src/pwa/`, `public/sw.js` | Service worker registration and service worker |

### Automatic area

"Automática" is the first option in the area list. In this mode the app works out your area from your location, which is checked when the app opens, when you return to it, and when you tap "Mi ubicación" or "Automática". When the detected area changes, the app switches to it and shows a short notice. Choosing an area by hand turns automatic mode off until you choose "Automática" again.

Detection runs in the browser, using a small index bundled with the app: one averaged point per 0.2 degree cell for each area, about 1,400 points in total. The app does not geocode your position and does not look up your IP address. Your position never leaves the device; it is compared with the index in memory and is not stored. The index is an approximation, so positions near a border can land in a neighbouring area. Choosing the area by hand avoids that.

To regenerate the index, run the script with a saved copy of the government's all-stations response (a JSON file with the `ListaEESSPrecio` list):

```sh
node scripts/build-area-index.mjs <all-stations.json>
```

This rewrites `src/data/areaIndex.ts`. It is run by hand and is not part of `npm run build`. Commit the regenerated file.

The API answers per area. For the Canary Islands it returns a whole province (Las Palmas or Santa Cruz de Tenerife), and for the Balearic Islands a whole province (Illes Balears), so those provinces are split into islands: each station is assigned to an island by municipality ID, or by coordinates as a fallback.

Prices refresh on load, on demand, and on returning to the app when they are over 30 minutes old. Price tiers compare all stations selling the selected fuel and do not change while searching.

## Deployment

GitHub Actions tests and builds every pull request and every push to `main`. Pushes to `main` are then deployed to GitHub Pages. See [the workflow](.github/workflows/deploy.yml).

## Privacy

Your location is used in the browser to sort stations, centre the map and, in "Automática", find your area. It is never sent to a server, neither the app's own nor the government price service, and it is not stored. Area detection compares it with the bundled index in memory, without any geocoding or IP lookup. The area is sent to the government price service as part of the request: the area you choose, or in "Automática" the area the app detected, so that service can tell which province you are probably in. Map tiles are requested from OpenStreetMap, which can reveal the area being viewed. Preferences and cached prices are kept in local storage.

## Data sources

- Prices and station data: [Spanish government fuel price service](https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/help)
- Map: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)

This is an unofficial project. Prices may be out of date, so check them at the station.

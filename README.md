# RESQ-X

**AI-Assisted Personal Safety and Digital Privacy Platform**

RESQ-X is a mobile-first personal safety platform designed to help users identify potential safety risks, navigate safer walking routes, detect nearby Bluetooth trackers, protect personal photos and trigger emergency alerts.

**Live Application:** https://resq-x.resqx-app.workers.dev

**GitHub Repository:** https://github.com/FarhanAkhtar2401/RESQ-X

> **Important:** RESQ-X is a safety prototype, not an officially recognized emergency-response service. Always contact local emergency services during an actual emergency. In India, call 112.

---

## 1. Key Features

### TrackShield — Bluetooth Tracker Detection
- Scans nearby Bluetooth advertisements where supported by the browser or native Bluetooth integration.
- Identifies supported tracker advertisement formats, including Apple Find My, Google Find Hub, Samsung SmartTag and Tile.
- Maintains signal-strength observations and scan history.
- Supports trusted-device management and repeated-detection warnings.
- Provides an optional sample mode for demonstrations.

**Limitation:** Scanning is foreground-only. Detection does not establish that a person is stalking or tracking the user.

### RouteShield — Safer Walking Routes
- Uses OpenStreetMap data to retrieve pedestrian street networks.
- Supports GPS-based and manually selected origin and destination points.
- Compares shortest and weighted walking routes.
- Evaluates available street-lighting and nearby activity information.
- Displays route geometry on an interactive map.

Route weighting uses the following heuristic:

`cost = length × [1 + 2.5 × (1 − lighting) + 1.5 × (1 − activity)]`

Lighting values:
- `1` — Lit
- `0` — Explicitly unlit
- `0.5` — Unknown

Activity is estimated using selected nearby amenities within 75 metres, capped at three.

**Limitation:** This is an experimental route-weighting heuristic, not a validated safety score. OpenStreetMap information can be incomplete or outdated.

### DeepCloak — Digital Photo Protection
- Accepts supported image files.
- Processes images locally in the browser.
- Applies bounded pixel-level perturbations.
- Provides original and processed image previews.
- Allows users to export the processed image.
- Displays image-quality measurements such as PSNR.

**Limitation:** The current implementation uses simulated random pixel perturbations. It does not establish measured protection against facial-recognition systems or guarantee anonymity.

### Emergency SOS
- Provides a cancellable emergency countdown.
- Supports optional location sharing.
- Sends emergency notifications to eligible verified Telegram contacts.
- Displays individual delivery statuses.
- Provides an SMS fallback through the phone's messaging application.
- Provides quick access to India's emergency number, 112.

### Trusted Circle
- Allows users to add and manage trusted contacts.
- Supports Telegram invitation and contact verification.
- Supports simulated verification for demonstrations.
- Connects verified Telegram contacts to emergency notifications.

**Limitation:** Simulated contacts do not receive actual emergency messages. Telegram delivery depends on the bot configuration and recipient setup.

### Audio Trigger
- Provides microphone-based audio monitoring when explicitly enabled.
- Includes voice phrase recognition and scream-detection functionality.
- Supports on-device recognition components.
- Uses an SOS countdown before triggering an alert.

**Limitation:** Audio monitoring is foreground-only. Detection thresholds require further real-world testing and calibration.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Styling | CSS |
| Icons | Lucide React |
| Backend | Cloudflare Workers |
| Database | Cloudflare D1 |
| Database migrations | SQL |
| Deployment | Cloudflare Workers |
| Static hosting | Cloudflare Workers Assets |
| Routing data | OpenStreetMap and Overpass API |
| Emergency notifications | Telegram Bot API |
| Bluetooth | Web Bluetooth / Capacitor BluetoothLe integration |
| Audio processing | AudioWorklet, Vosk and MediaPipe Audio Tasks |
| Photo processing | Browser-based image processing |
| Native packaging | Capacitor |

---

## 3. System Architecture

RESQ-X uses a serverless architecture.

### Frontend
- React and TypeScript provide the user interface.
- Vite builds the production frontend.
- Cloudflare serves the generated static assets.

### Backend
- Cloudflare Workers handles HTTP requests and application logic.
- Authentication, contacts, SOS alerts and routing are handled through Worker modules.
- API requests are organized under `/api/v1/`.

### Database
- Cloudflare D1 provides the application database.
- SQL migrations are maintained in `cloudflare/migrations/`.
- The Worker accesses the database through the `DB` binding.

### Telegram Integration
- Telegram Bot API handles emergency notifications.
- Telegram webhook requests are received at `/telegram/webhook`.
- Verified contacts can receive emergency notifications.

### Request Flow

Browser / Mobile PWA  
↓  
Cloudflare Workers  
↓  
Authentication and API routing  
↓  
Cloudflare D1 / Telegram / OpenStreetMap services  
↓  
Response to the frontend

---

## 4. Project Structure

```text
resq-x/
│
├── cloudflare/
│   ├── auth.js
│   ├── contacts.js
│   ├── routing.js
│   ├── telegram.js
│   ├── worker.js
│   └── migrations/
│       └── 0001_initial.sql
│
├── src/
│   ├── components/
│   ├── lib/
│   └── ...
│
├── public/
├── scripts/
├── tests/
├── shared/
│
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── wrangler.toml
├── index.html
└── README.md
```

---

## 5. Cloudflare Configuration

The application uses the following configuration in `wrangler.toml`:

| Setting | Configuration |
|---|---|
| Worker name | `resq-x` |
| Worker entry point | `cloudflare/worker.js` |
| Compatibility date | `2026-12-01` |
| Compatibility flag | `nodejs_compat` |
| Static assets directory | `./dist` |
| Asset binding | `ASSETS` |
| Database binding | `DB` |
| D1 database | `resq-x-db` |
| Migrations directory | `cloudflare/migrations` |

The Worker handles:

- `/health` — application and database health check.
- `/api/v1/` — application API.
- `/telegram/webhook` — Telegram webhook.
- Other requests — frontend static assets.

The health endpoint checks database connectivity and reports whether Telegram alerts are configured or the application is operating in simulation mode.

---

## 6. Installation and Local Development

### Prerequisites

- Node.js 22.13 or later.
- npm.
- Git.
- A Cloudflare account for deployment.

### Clone the repository

```bash
git clone https://github.com/FarhanAkhtar2401/RESQ-X.git
cd RESQ-X
```

### Install dependencies

```bash
npm install
```

### Start local development

```bash
npm run dev
```

The project also provides separate frontend and legacy development API scripts. The production deployment uses Cloudflare Workers.

### Build the application

```bash
npm run build
```

The build performs TypeScript checking, creates the Vite production bundle and builds the service worker.

### Windows PowerShell users

If PowerShell blocks `npm.ps1` or `npx.ps1`, use the Windows command wrappers:

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd run build
```

---

## 7. Cloudflare Deployment

The production application is deployed using Cloudflare Workers and D1.

### Build the frontend

```bash
npm run build
```

### Apply D1 migrations

```bash
npx wrangler d1 migrations apply resq-x-db --remote
```

### Deploy the Worker

```bash
npx wrangler deploy
```

On Windows PowerShell, the equivalent commands are:

```powershell
npm.cmd run build
npx.cmd wrangler d1 migrations apply resq-x-db --remote
npx.cmd wrangler deploy
```

### Environment variables and secrets

Configure the required production environment variables and secrets in Cloudflare.

Important configuration includes:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `APP_ORIGIN`, where configured

Keep credentials private. Never commit real bot tokens, webhook secrets or other sensitive values to GitHub.

The Telegram webhook must be configured to point to the deployed Worker endpoint:

```text
https://YOUR-WORKER-DOMAIN/telegram/webhook
```

Do not expose secret values in documentation or screenshots.

---

## 8. Security and Privacy

RESQ-X implements several privacy-conscious design choices:

- Authentication and session handling are performed by the backend.
- Application data is stored in Cloudflare D1.
- API responses use no-store caching.
- Mutating API requests undergo origin validation.
- JSON request bodies are validated and size-limited.
- Passwords are handled through the authentication module.
- Telegram credentials are configured as environment secrets.
- Photo processing takes place locally in the browser.
- Audio processing is designed to run on the device.
- Bluetooth scanning requires user permission.
- Location access is optional for emergency alerts.

The project is a prototype and requires further security review before production use at scale.

---

## 9. Testing and Validation

Available project commands:

| Command | Purpose |
|---|---|
| `npm test` | Runs the project's automated test suites |
| `npm run test:ui` | Runs UI navigation regression tests |
| `npm run test:e2e` | Runs browser end-to-end tests |
| `npm run test:live` | Checks live OpenStreetMap routing |
| `npm run build` | TypeScript checks and production build |

Testing should distinguish between automated tests, simulated feature demonstrations and actual physical-device or external-service validation.

---

## 10. Known Limitations

- RESQ-X is a prototype and not an emergency dispatch service.
- RouteShield depends on the availability and completeness of OpenStreetMap data.
- Bluetooth scanning depends on browser and device capabilities.
- Background Bluetooth and microphone monitoring are not implemented.
- DeepCloak does not guarantee protection against facial recognition.
- Audio detection thresholds require further calibration.
- Telegram alerts require a correctly configured bot and verified recipients.
- SMS fallback requires the user to send the prepared message.
- Native Android and iOS packaging requires additional platform-specific setup and testing.

---

## 11. Future Enhancements

Potential future improvements include:

- Improved tracker identification and proximity analysis.
- More comprehensive street-lighting and pedestrian-safety datasets.
- Further validation of RouteShield's route-weighting algorithm.
- Improved photo-protection techniques and model-based evaluation.
- More robust audio detection across environments and accents.
- Native background sensing with appropriate platform permissions.
- Expanded emergency notification and reliability testing.

---

## 12. Live Project

**RESQ-X — Personal Safety and Digital Privacy Platform**

Live Application: https://resq-x.resqx-app.workers.dev

GitHub: https://github.com/FarhanAkhtar2401/RESQ-X

**Developed as a final-year MCA project.**

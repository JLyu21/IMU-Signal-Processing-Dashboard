# Real-Time Mobile IMU Signal Processing Dashboard

A full-stack demo that turns a phone browser into a mobile IMU sensor node and a laptop browser into a live signal-processing dashboard. The phone streams accelerometer and gyroscope values over WebSocket; the dashboard charts the signals, classifies motion, records samples, and exports CSV data.

## Features

- React + Vite frontend with two focused pages:
  - `/phone` requests motion permission and streams sensor samples.
  - `/phone` can also generate demo IMU samples when a browser blocks real sensors.
  - `/dashboard` displays live line charts, connection state, classification, recording controls, and CSV export.
- Node.js + Express backend with a `ws` WebSocket relay at `/ws`.
- Same-origin production behavior so HTTPS automatically uses `wss://`.
- Simple, explainable motion classification rules for idle, walking, running/shaking, and sudden impact.

## Project Structure

```text
.
├── client/
│   ├── index.html
│   ├── package.json
│   └── src/
│       ├── main.jsx
│       └── styles.css
├── server/
│   ├── package.json
│   └── src/
│       └── index.js
├── package.json
└── README.md
```

## Setup

This project expects Node.js 20 or newer.

On this Windows PowerShell machine, use `npm.cmd` if `npm` is blocked by execution policy:

```powershell
npm.cmd install
npm.cmd run dev
```

Development URLs:

- Dashboard: `http://localhost:5173/dashboard`
- Phone page: `http://localhost:5173/phone`
- Backend health: `http://localhost:3001/health`
- WebSocket: `ws://localhost:3001/ws`

Production build:

```powershell
npm.cmd run build
npm.cmd start
```

After building, Express serves the React app from `client/dist`:

- `http://localhost:3001/dashboard`
- `http://localhost:3001/phone`

## Phone Testing And HTTPS

Mobile motion APIs are restricted by browser security rules. Many browsers require a secure context for sensor access, and iOS Safari also requires `DeviceMotionEvent.requestPermission()` from a user tap.

For a real phone demo, serve the app over HTTPS on your local network. One common flow is:

1. Create a trusted local certificate with a tool such as `mkcert`.
2. Start the server with certificate paths:

```powershell
$env:HTTPS_KEY="C:\path\to\localhost-key.pem"
$env:HTTPS_CERT="C:\path\to\localhost.pem"
npm.cmd start
```

3. Open `https://YOUR_LAPTOP_LAN_IP:3001/phone` on the phone and `https://YOUR_LAPTOP_LAN_IP:3001/dashboard` on the laptop.

If the phone and laptop cannot reach each other, check firewall rules and ensure both devices are on the same network.

## No-Phone Or Blocked-Sensor Demo

iPhone Safari requires HTTPS for real motion sensors. If that gets in the way during a classroom demo, use the built-in simulator:

1. Open `http://localhost:3001/dashboard` in one laptop tab.
2. Open `http://localhost:3001/phone` in another laptop tab.
3. Click **Use demo motion** on the phone page.

The demo stream uses the same WebSocket path and message format as the real phone sensor. It cycles through idle, walking-like movement, running/shaking, and sudden impact so the charts, classifier, recording buffer, and CSV export can all be demonstrated without mobile browser permissions.

## Architecture

The phone page listens for `devicemotion` events, normalizes the sample, and sends this message shape:

```json
{
  "type": "sensor-sample",
  "timestamp": 1730000000000,
  "acceleration": {
    "x": 0,
    "y": 0,
    "z": 9.81,
    "magnitude": 9.81
  },
  "gyroscope": {
    "alpha": 0,
    "beta": 0,
    "gamma": 0
  }
}
```

The backend keeps a role for each WebSocket client:

- `phone` clients can publish sensor samples.
- `dashboard` clients receive sensor samples.
- All clients receive server status updates with connected client counts.

The dashboard keeps recent samples for charting and a larger browser-memory buffer for CSV export. No database is required for this demo.

## Signal Processing Concepts

- **Acceleration components:** `x`, `y`, and `z` describe acceleration along phone axes. Depending on browser support, the app prefers `accelerationIncludingGravity` so a resting phone still reports roughly earth gravity.
- **Magnitude:** `sqrt(x² + y² + z²)` compresses the acceleration vector into one scalar signal that is easier to threshold.
- **Gyroscope rotation rate:** `alpha`, `beta`, and `gamma` come from `rotationRate` and are useful for detecting shaking or turning.
- **Sliding window:** the dashboard classifies motion using the most recent samples instead of a single instant.
- **Variance:** low acceleration variance usually means idle; moderate variance suggests walking; high variance suggests running or shaking.
- **Spike detection:** a sudden jump in magnitude is classified as sudden impact.

## Classification Rules

The dashboard uses intentionally simple rules so the demo is easy to explain:

- `sudden impact`: current magnitude spike is very large or absolute magnitude is high.
- `running/shaking`: recent magnitude variation is high or gyroscope activity is high.
- `walking`: recent magnitude variation or gyroscope activity is moderate.
- `idle`: motion remains low and stable.

These thresholds are practical demo defaults. For a production system, collect labeled data and tune thresholds per device, sampling rate, and use case.

## CSV Export

CSV export includes:

- timestamp
- acceleration x/y/z
- acceleration magnitude
- gyroscope alpha/beta/gamma
- classification

Recording is kept in browser memory and capped to protect the page from unbounded growth during long demos.

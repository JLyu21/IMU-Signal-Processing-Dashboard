import React from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, BarChart3, Radio, Smartphone } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import './styles.css';

const MAX_CHART_POINTS = 160;
const RECORDING_LIMIT = 15000;

function getWebSocketUrl() {
  const isDev = import.meta.env.DEV;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = isDev ? `${window.location.hostname}:3001` : window.location.host;
  return `${protocol}//${host}/ws`;
}

function clampNumber(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeSample(event) {
  const sourceAcceleration = event.accelerationIncludingGravity || event.acceleration || {};
  const rotation = event.rotationRate || {};
  const x = clampNumber(sourceAcceleration.x);
  const y = clampNumber(sourceAcceleration.y);
  const z = clampNumber(sourceAcceleration.z);
  const magnitude = Math.sqrt(x * x + y * y + z * z);

  return {
    type: 'sensor-sample',
    timestamp: Date.now(),
    acceleration: {
      x,
      y,
      z,
      magnitude
    },
    gyroscope: {
      alpha: clampNumber(rotation.alpha),
      beta: clampNumber(rotation.beta),
      gamma: clampNumber(rotation.gamma)
    }
  };
}

function normalizeGenericSensorSample(accelerometer, gyroscope) {
  const x = clampNumber(accelerometer?.x);
  const y = clampNumber(accelerometer?.y);
  const z = clampNumber(accelerometer?.z);
  const magnitude = Math.sqrt(x * x + y * y + z * z);

  return {
    type: 'sensor-sample',
    timestamp: Date.now(),
    acceleration: {
      x,
      y,
      z,
      magnitude
    },
    gyroscope: {
      alpha: clampNumber(gyroscope?.x),
      beta: clampNumber(gyroscope?.y),
      gamma: clampNumber(gyroscope?.z)
    }
  };
}

function createDemoSample(startedAt) {
  const elapsed = (performance.now() - startedAt) / 1000;
  const stage = Math.floor(elapsed / 8) % 4;
  const t = elapsed * Math.PI * 2;

  if (stage === 0) {
    return makeDemoSample(0.05 * Math.sin(t), 0.04 * Math.cos(t * 0.8), 9.78 + 0.04 * Math.sin(t * 0.5), 1, 1, 0.5);
  }

  if (stage === 1) {
    return makeDemoSample(1.2 * Math.sin(t * 1.7), 0.8 * Math.cos(t * 1.7), 9.81 + 1.0 * Math.sin(t * 3.4), 18, 10, 8);
  }

  if (stage === 2) {
    return makeDemoSample(4.2 * Math.sin(t * 4.5), 3.3 * Math.cos(t * 3.9), 9.81 + 5.2 * Math.sin(t * 5.2), 110, 175, 130);
  }

  const impactPulse = Math.max(0, Math.sin((elapsed % 8) * Math.PI * 1.6)) ** 9;
  return makeDemoSample(
    0.4 * Math.sin(t) + impactPulse * 8,
    0.3 * Math.cos(t) - impactPulse * 5,
    9.81 + impactPulse * 18,
    16 + impactPulse * 230,
    14 + impactPulse * 160,
    12 + impactPulse * 120
  );
}

function makeDemoSample(x, y, z, alpha, beta, gamma) {
  const magnitude = Math.sqrt(x * x + y * y + z * z);
  return {
    type: 'sensor-sample',
    timestamp: Date.now(),
    acceleration: { x, y, z, magnitude },
    gyroscope: { alpha, beta, gamma }
  };
}

function classifyMotion(samples) {
  if (samples.length < 6) {
    return { state: 'idle', confidence: 'warming up' };
  }

  const windowed = samples.slice(-32);
  const magnitudes = windowed.map((sample) => sample.acceleration.magnitude);
  const latest = windowed[windowed.length - 1];
  const meanMagnitude = magnitudes.reduce((sum, value) => sum + value, 0) / magnitudes.length;
  const variance =
    magnitudes.reduce((sum, value) => sum + Math.pow(value - meanMagnitude, 2), 0) / magnitudes.length;
  const stdDev = Math.sqrt(variance);
  const gyroActivity =
    (Math.abs(latest.gyroscope.alpha) + Math.abs(latest.gyroscope.beta) + Math.abs(latest.gyroscope.gamma)) / 3;
  const spike = Math.abs(latest.acceleration.magnitude - meanMagnitude);

  // These intentionally simple thresholds make the behavior explainable during a live demo.
  if (spike > 16 || latest.acceleration.magnitude > 24) {
    return { state: 'sudden impact', confidence: `spike ${spike.toFixed(1)}` };
  }
  if (stdDev > 4.2 || gyroActivity > 160) {
    return { state: 'running/shaking', confidence: `variation ${stdDev.toFixed(1)}` };
  }
  if (stdDev > 0.9 || gyroActivity > 35) {
    return { state: 'walking', confidence: `variation ${stdDev.toFixed(1)}` };
  }
  return { state: 'idle', confidence: `variation ${stdDev.toFixed(1)}` };
}

function useWebSocket(role, onMessage) {
  const [status, setStatus] = React.useState('connecting');
  const socketRef = React.useRef(null);
  const onMessageRef = React.useRef(onMessage);

  React.useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  React.useEffect(() => {
    let reconnectTimer;
    let closedByEffect = false;

    const connect = () => {
      const socket = new WebSocket(getWebSocketUrl());
      socketRef.current = socket;
      setStatus('connecting');

      socket.addEventListener('open', () => {
        setStatus('connected');
        socket.send(JSON.stringify({ type: 'register', role }));
      });

      socket.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(event.data);
          onMessageRef.current?.(message);
        } catch (error) {
          console.warn('Ignored malformed WebSocket message', error);
        }
      });

      socket.addEventListener('close', () => {
        setStatus('disconnected');
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connect, 1200);
        }
      });

      socket.addEventListener('error', () => {
        setStatus('error');
      });
    };

    connect();

    return () => {
      closedByEffect = true;
      window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
  }, [role]);

  const sendJson = React.useCallback((message) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }, []);

  return { status, sendJson };
}

function StatusPill({ status }) {
  return <span className={`status-pill status-${status}`}>{status}</span>;
}

function MetricCard({ label, value, detail }) {
  return (
    <section className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </section>
  );
}

function PhonePage() {
  const [permission, setPermission] = React.useState('not requested');
  const [supportNote, setSupportNote] = React.useState('');
  const [streaming, setStreaming] = React.useState(false);
  const [streamMode, setStreamMode] = React.useState(null);
  const [latestSample, setLatestSample] = React.useState(null);
  const [sentCount, setSentCount] = React.useState(0);
  const lastSentAt = React.useRef(0);
  const demoStartedAt = React.useRef(0);
  const { status, sendJson } = useWebSocket('phone');

  const startDemoStream = () => {
    demoStartedAt.current = performance.now();
    setPermission('demo');
    setSupportNote('Demo mode is generating realistic IMU data on this device. It uses the same WebSocket stream as a real phone sensor.');
    setStreamMode('demo');
    setStreaming(true);
  };

  const stopStream = () => {
    setStreaming(false);
    setStreamMode(null);
  };

  const requestPermission = async () => {
    setSupportNote('');

    if (!window.isSecureContext && window.location.hostname !== 'localhost') {
      setPermission('blocked');
      setSupportNote('Motion sensors usually require HTTPS on phones. Use HTTPS, Android Chrome secure-origin flag, or a trusted tunnel.');
      return;
    }

    if (window.DeviceMotionEvent) {
      try {
        // iOS requires this request to happen inside a user gesture.
        if (typeof window.DeviceMotionEvent.requestPermission === 'function') {
          const result = await window.DeviceMotionEvent.requestPermission();
          setPermission(result);
          setStreamMode(result === 'granted' ? 'devicemotion' : null);
          setStreaming(result === 'granted');
          return;
        }

        setPermission('granted');
        setStreamMode('devicemotion');
        setStreaming(true);
        return;
      } catch (error) {
        console.error(error);
        setPermission('denied');
        setStreaming(false);
        return;
      }
    }

    if ('Accelerometer' in window || 'Gyroscope' in window) {
      setPermission('granted');
      setStreamMode('generic');
      setStreaming(true);
      return;
    }

    setPermission('not supported');
    setSupportNote('This browser does not expose motion sensors. Try Safari on iPhone or Chrome on Android.');
  };

  React.useEffect(() => {
    if (!streaming || streamMode !== 'generic') return undefined;

    let accelerometer;
    let gyroscope;
    let timer;

    try {
      // Generic Sensor API names gyro axes x/y/z; the app maps them to alpha/beta/gamma for one dashboard shape.
      if ('Accelerometer' in window) {
        accelerometer = new window.Accelerometer({ frequency: 30 });
        accelerometer.start();
      }
      if ('Gyroscope' in window) {
        gyroscope = new window.Gyroscope({ frequency: 30 });
        gyroscope.start();
      }
    } catch (error) {
      console.error(error);
      setPermission('denied');
      setSupportNote('The browser blocked sensor startup. HTTPS and browser sensor permissions are required.');
      return;
    }

    timer = window.setInterval(() => {
      const sample = normalizeGenericSensorSample(accelerometer, gyroscope);
      setLatestSample(sample);
      if (sendJson(sample)) {
        setSentCount((count) => count + 1);
      }
    }, 33);

    return () => {
      window.clearInterval(timer);
      accelerometer?.stop();
      gyroscope?.stop();
    };
  }, [sendJson, streamMode, streaming]);

  React.useEffect(() => {
    if (!streaming || streamMode !== 'demo') return undefined;

    const timer = window.setInterval(() => {
      const sample = createDemoSample(demoStartedAt.current);
      setLatestSample(sample);
      if (sendJson(sample)) {
        setSentCount((count) => count + 1);
      }
    }, 33);

    return () => window.clearInterval(timer);
  }, [sendJson, streamMode, streaming]);

  React.useEffect(() => {
    if (!streaming || streamMode !== 'devicemotion') return undefined;

    const handleMotion = (event) => {
      const now = performance.now();
      if (now - lastSentAt.current < 33) return;
      lastSentAt.current = now;

      const sample = normalizeSample(event);
      setLatestSample(sample);

      if (sendJson(sample)) {
        setSentCount((count) => count + 1);
      }
    };

    window.addEventListener('devicemotion', handleMotion);
    return () => window.removeEventListener('devicemotion', handleMotion);
  }, [sendJson, streamMode, streaming]);

  return (
    <main className="phone-shell">
      <section className="phone-hero">
        <div>
          <p className="eyebrow"><Smartphone size={16} /> Phone Sensor Node</p>
          <h1>Stream live IMU data</h1>
          <p>
            Keep this page open on the phone. Once permission is granted, the browser sends accelerometer
            and gyroscope samples to the dashboard over WebSocket.
          </p>
        </div>
        <div className="phone-panel">
          <div className="panel-row">
            <span>WebSocket</span>
            <StatusPill status={status} />
          </div>
          <div className="panel-row">
            <span>Motion access</span>
            <StatusPill status={permission.replaceAll(' ', '-')} />
          </div>
          {supportNote ? <p className="support-note">{supportNote}</p> : null}
          <div className="phone-actions">
            <button className="primary-button" type="button" onClick={requestPermission} disabled={streaming}>
              <Radio size={18} /> Enable sensor stream
            </button>
            <button className="secondary-button" type="button" onClick={streaming ? stopStream : startDemoStream}>
              {streaming ? 'Stop stream' : 'Use demo motion'}
            </button>
          </div>
        </div>
      </section>

      <section className="phone-grid">
        <MetricCard label="Samples sent" value={sentCount.toLocaleString()} detail="throttled to about 30 Hz" />
        <MetricCard
          label="Acceleration magnitude"
          value={latestSample ? latestSample.acceleration.magnitude.toFixed(2) : '0.00'}
          detail="m/s² including gravity when available"
        />
        <MetricCard
          label="Gyroscope avg"
          value={
            latestSample
              ? (
                  (Math.abs(latestSample.gyroscope.alpha) +
                    Math.abs(latestSample.gyroscope.beta) +
                    Math.abs(latestSample.gyroscope.gamma)) /
                  3
                ).toFixed(1)
              : '0.0'
          }
          detail="deg/s rotation rate"
        />
      </section>

      <section className="raw-readout">
        <h2>Live sample</h2>
        <div className="readout-grid">
          {['x', 'y', 'z', 'magnitude'].map((key) => (
            <div key={key}>
              <span>accel {key}</span>
              <strong>{latestSample ? latestSample.acceleration[key].toFixed(2) : '0.00'}</strong>
            </div>
          ))}
          {['alpha', 'beta', 'gamma'].map((key) => (
            <div key={key}>
              <span>gyro {key}</span>
              <strong>{latestSample ? latestSample.gyroscope[key].toFixed(2) : '0.00'}</strong>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

function DashboardPage() {
  const [samples, setSamples] = React.useState([]);
  const [recording, setRecording] = React.useState(true);
  const [recordedSamples, setRecordedSamples] = React.useState([]);
  const [serverCounts, setServerCounts] = React.useState({ phones: 0, dashboards: 0 });
  const classification = React.useMemo(() => classifyMotion(samples), [samples]);

  const onSocketMessage = React.useCallback(
    (message) => {
      if (message.type === 'server-status') {
        setServerCounts(message.clients);
      }

      if (message.type === 'sensor-sample') {
        setSamples((current) => [...current.slice(-(MAX_CHART_POINTS - 1)), message]);
        if (recording) {
          setRecordedSamples((current) => {
            const next = [...current.slice(-(RECORDING_LIMIT - 1)), message];
            return [...next.slice(0, -1), { ...message, classification: classifyMotion(next).state }];
          });
        }
      }
    },
    [recording]
  );

  const { status } = useWebSocket('dashboard', onSocketMessage);
  const latest = samples[samples.length - 1];
  const chartData = samples.map((sample) => ({
    time: new Date(sample.timestamp).toLocaleTimeString([], {
      minute: '2-digit',
      second: '2-digit'
    }),
    ax: Number(sample.acceleration.x.toFixed(2)),
    ay: Number(sample.acceleration.y.toFixed(2)),
    az: Number(sample.acceleration.z.toFixed(2)),
    magnitude: Number(sample.acceleration.magnitude.toFixed(2)),
    alpha: Number(sample.gyroscope.alpha.toFixed(2)),
    beta: Number(sample.gyroscope.beta.toFixed(2)),
    gamma: Number(sample.gyroscope.gamma.toFixed(2))
  }));

  const exportCsv = () => {
    const header = [
      'timestamp',
      'accel_x',
      'accel_y',
      'accel_z',
      'accel_magnitude',
      'gyro_alpha',
      'gyro_beta',
      'gyro_gamma',
      'classification'
    ];

    const rows = recordedSamples.map((sample) => [
        new Date(sample.timestamp).toISOString(),
        sample.acceleration.x,
        sample.acceleration.y,
        sample.acceleration.z,
        sample.acceleration.magnitude,
        sample.gyroscope.alpha,
        sample.gyroscope.beta,
        sample.gyroscope.gamma,
        sample.classification || 'idle'
      ]);

    // Blob download keeps CSV export entirely client-side and avoids needing a database.
    const csv = [header, ...rows]
      .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `imu-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <div>
          <p className="eyebrow"><Activity size={16} /> Real-Time IMU Dashboard</p>
          <h1>Live mobile sensor signal processing</h1>
        </div>
        <div className="header-actions">
          <StatusPill status={status} />
          <button className="secondary-button" type="button" onClick={() => setRecording((value) => !value)}>
            {recording ? 'Pause recording' : 'Resume recording'}
          </button>
          <button className="secondary-button" type="button" onClick={() => setRecordedSamples([])}>
            Clear
          </button>
          <button className="primary-button" type="button" onClick={exportCsv} disabled={recordedSamples.length === 0}>
            Export CSV
          </button>
        </div>
      </header>

      <section className="dashboard-metrics">
        <MetricCard label="Motion state" value={classification.state} detail={classification.confidence} />
        <MetricCard
          label="Acceleration magnitude"
          value={latest ? latest.acceleration.magnitude.toFixed(2) : '0.00'}
          detail="latest sample"
        />
        <MetricCard
          label="Phones online"
          value={serverCounts.phones}
          detail={`${serverCounts.dashboards} dashboard${serverCounts.dashboards === 1 ? '' : 's'} connected`}
        />
        <MetricCard label="Recorded rows" value={recordedSamples.length.toLocaleString()} detail="stored in browser memory" />
      </section>

      <section className="chart-grid">
        <SignalChart title="Acceleration" data={chartData} lines={ACCEL_LINES} />
        <SignalChart title="Gyroscope" data={chartData} lines={GYRO_LINES} />
      </section>
    </main>
  );
}

const ACCEL_LINES = [
  { key: 'ax', label: 'x', color: '#0f766e' },
  { key: 'ay', label: 'y', color: '#b45309' },
  { key: 'az', label: 'z', color: '#4f46e5' },
  { key: 'magnitude', label: 'magnitude', color: '#dc2626' }
];

const GYRO_LINES = [
  { key: 'alpha', label: 'alpha', color: '#2563eb' },
  { key: 'beta', label: 'beta', color: '#9333ea' },
  { key: 'gamma', label: 'gamma', color: '#16a34a' }
];

function SignalChart({ title, data, lines }) {
  return (
    <section className="chart-panel">
      <div className="chart-title">
        <BarChart3 size={18} />
        <h2>{title}</h2>
      </div>
      <div className="chart-wrap">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#d9e2ec" />
            <XAxis dataKey="time" minTickGap={28} tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} width={42} />
            <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#cbd5e1' }} />
            <Legend />
            {lines.map((line) => (
              <Line
                key={line.key}
                type="monotone"
                dataKey={line.key}
                name={line.label}
                stroke={line.color}
                dot={false}
                strokeWidth={2}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function HomePage() {
  return (
    <main className="home-shell">
      <section>
        <p className="eyebrow"><Radio size={16} /> IMU Lab</p>
        <h1>Real-Time Mobile IMU Signal Processing Dashboard</h1>
        <p>Use a phone as the sensor node and a laptop as the live processing dashboard.</p>
        <div className="home-actions">
          <a className="primary-button" href="/phone">Open phone page</a>
          <a className="secondary-button" href="/dashboard">Open dashboard</a>
        </div>
      </section>
    </main>
  );
}

function App() {
  const path = window.location.pathname;

  if (path === '/phone') return <PhonePage />;
  if (path === '/dashboard') return <DashboardPage />;
  return <HomePage />;
}

createRoot(document.getElementById('root')).render(<App />);

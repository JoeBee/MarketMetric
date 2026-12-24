import React, { useEffect, useState } from 'react';

interface SplashScreenProps {
  ready: boolean;
}

const MIN_VISIBLE_MS = 2800;
const FADE_OUT_MS = 550;

export const SplashScreen: React.FC<SplashScreenProps> = ({ ready }) => {
  const [minElapsed, setMinElapsed] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinElapsed(true), MIN_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready || !minElapsed || hiding) return;
    setHiding(true);
    const timer = window.setTimeout(() => setUnmounted(true), FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [ready, minElapsed, hiding]);

  if (unmounted) return null;

  return (
    <div
      className={`splash-screen ${hiding ? 'splash-hiding' : ''}`}
      role="status"
      aria-label="Loading Market Metric"
    >
      <div className="splash-content">
        <svg
          className="splash-logo"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 192 192"
          width="196"
          height="196"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="splash-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#1e293b" />
            </linearGradient>
            <linearGradient id="splash-line" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="50%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#a7f3d0" />
            </linearGradient>
          </defs>
          <rect
            width="192"
            height="192"
            rx="40"
            fill="url(#splash-bg)"
            stroke="rgba(148, 163, 184, 0.16)"
            strokeWidth="2"
          />
          <g stroke="#334155" strokeWidth="2" opacity="0.55">
            <line x1="28" y1="52" x2="164" y2="52" />
            <line x1="28" y1="96" x2="164" y2="96" />
            <line x1="28" y1="140" x2="164" y2="140" />
          </g>
          <polyline
            className="splash-line-draw"
            fill="none"
            stroke="url(#splash-line)"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
            points="30,136 66,104 94,118 130,68 162,48"
          />
          <circle className="splash-dot-ring" cx="162" cy="48" r="15" fill="#34d399" />
          <circle className="splash-dot" cx="162" cy="48" r="9" fill="#34d399" />
        </svg>
        <div className="splash-title">Market Metric</div>
        <div className="splash-subtitle">Loading market signals…</div>
      </div>
    </div>
  );
};

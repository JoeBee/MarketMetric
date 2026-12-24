import React from 'react';
import { Loader2 } from 'lucide-react';

interface LoadingSpinnerProps {
  message?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'block' | 'inline' | 'overlay';
  className?: string;
}

const SIZE_MAP = {
  sm: 15,
  md: 24,
  lg: 34,
} as const;

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  message,
  size = 'md',
  variant = 'block',
  className = '',
}) => {
  const iconSize = SIZE_MAP[size];

  if (variant === 'inline') {
    return (
      <span className={`loading-inline ${className}`} role="status" aria-live="polite">
        <Loader2 size={iconSize} className="spin" aria-hidden="true" />
        {message && <span>{message}</span>}
      </span>
    );
  }

  if (variant === 'overlay') {
    return (
      <div className={`loading-overlay ${className}`} role="status" aria-live="polite" aria-busy="true">
        <div className="loading-overlay-card">
          <Loader2 size={iconSize} className="spin loading-spinner-icon" aria-hidden="true" />
          {message && <span className="loading-overlay-text">{message}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className={`simple-empty loading-block ${className}`} role="status" aria-live="polite" aria-busy="true">
      <Loader2 size={iconSize} className="spin loading-spinner-icon" aria-hidden="true" />
      {message && <div className="loading-block-text">{message}</div>}
    </div>
  );
};

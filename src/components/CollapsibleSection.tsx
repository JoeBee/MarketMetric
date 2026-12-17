import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface CollapsibleSectionProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  rightActions?: React.ReactNode;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onToggle?: (next: boolean) => void;
  children: React.ReactNode;
  bare?: boolean;
}

export const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  subtitle,
  badge,
  rightActions,
  defaultOpen = true,
  isOpen,
  onToggle,
  children,
  bare = false,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const open = isOpen !== undefined ? isOpen : internalOpen;

  const handleToggle = () => {
    const next = !open;
    if (onToggle) {
      onToggle(next);
    } else {
      setInternalOpen(next);
    }
  };

  return (
    <section className={bare ? 'collapsible-bare' : 'collapsible-section'}>
      <div className="collapsible-header">
        <button
          type="button"
          className="collapsible-trigger"
          onClick={handleToggle}
          aria-expanded={open}
        >
          <span className="collapsible-chevron">
            {open ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
          </span>
          <span className="collapsible-titles">
            <span className="collapsible-title-row">
              <span className="section-title">{title}</span>
              {badge}
            </span>
            {subtitle && <span className="section-sub">{subtitle}</span>}
          </span>
        </button>

        {rightActions && (
          <div className="collapsible-actions" onClick={(e) => e.stopPropagation()}>
            {rightActions}
          </div>
        )}
      </div>

      {open && <div className="collapsible-body">{children}</div>}
    </section>
  );
};

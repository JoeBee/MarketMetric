import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

interface InfoTooltipProps {
  title?: string;
  content: string;
  align?: 'left' | 'right' | 'center';
}

interface PopoverCoords {
  top: number;
  left: number;
  placeBelow: boolean;
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  title,
  content,
  align = 'center',
}) => {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const open = hoverOpen || pinnedOpen;

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popWidth = Math.min(280, window.innerWidth - 24);
    const estHeight = 140;
    const placeBelow = rect.top < estHeight + 16;

    let left = rect.left + rect.width / 2 - popWidth / 2;
    if (align === 'left') left = rect.left;
    else if (align === 'right') left = rect.right - popWidth;

    left = Math.max(12, Math.min(left, window.innerWidth - popWidth - 12));
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;

    setCoords({ top, left, placeBelow });
  }, [align]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!pinnedOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(target) &&
        (!popRef.current || !popRef.current.contains(target))
      ) {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [pinnedOpen]);

  return (
    <span
      className="info-tip-wrap"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        className={`info-tip-btn ${open ? 'active' : ''}`}
        aria-label={title ? `Info about ${title}` : 'More information'}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setPinnedOpen((prev) => {
            const next = !prev;
            if (!next) setHoverOpen(false);
            return next;
          });
        }}
      >
        <Info size={13} />
      </button>
      {open &&
        coords &&
        createPortal(
          <div
            ref={popRef}
            role="tooltip"
            className="info-tip-popover-portal"
            style={{
              top: coords.top,
              left: coords.left,
              transform: coords.placeBelow ? 'none' : 'translateY(-100%)',
            }}
            onMouseEnter={() => setHoverOpen(true)}
            onMouseLeave={() => setHoverOpen(false)}
            onClick={(e) => e.stopPropagation()}
          >
            {title && <strong className="info-tip-title">{title}</strong>}
            <span className="info-tip-body">{content}</span>
          </div>,
          document.body
        )}
    </span>
  );
};

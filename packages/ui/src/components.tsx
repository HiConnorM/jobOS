import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { MatchTier } from '@jobos/shared';

/**
 * The JobOS component set.
 *
 * Deliberately small and unopinionated about layout: screens compose these with
 * CSS-variable-driven inline styles rather than a utility framework, which
 * keeps the bundle free of runtime CSS and makes the theme a single source of
 * truth.
 */

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  title?: string;
  fullWidth?: boolean;
  type?: 'button' | 'submit';
}

const BUTTON_VARIANTS: Record<ButtonVariant, CSSProperties> = {
  primary: { background: 'var(--accent)', color: '#fff', borderColor: 'transparent' },
  secondary: {
    background: 'var(--bg-raised)',
    color: 'var(--text-primary)',
    borderColor: 'var(--border-default)',
  },
  ghost: { background: 'transparent', color: 'var(--text-secondary)', borderColor: 'transparent' },
  danger: { background: 'var(--danger-bg)', color: 'var(--danger)', borderColor: 'transparent' },
};

export function Button({
  children,
  onClick,
  variant = 'secondary',
  size = 'md',
  disabled = false,
  loading = false,
  icon,
  title,
  fullWidth = false,
  type = 'button',
}: ButtonProps) {
  const [hovered, setHovered] = useState(false);
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      title={title}
      disabled={isDisabled}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-2)',
        padding: size === 'sm' ? '4px 9px' : '6px 12px',
        fontSize: size === 'sm' ? 'var(--text-xs)' : 'var(--text-sm)',
        fontWeight: 500,
        lineHeight: 1.4,
        borderRadius: 'var(--radius-md)',
        border: '1px solid',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        opacity: isDisabled ? 0.5 : 1,
        width: fullWidth ? '100%' : undefined,
        whiteSpace: 'nowrap',
        transition: `all var(--transition)`,
        filter: hovered && !isDisabled ? 'brightness(1.15)' : undefined,
        ...BUTTON_VARIANTS[variant],
      }}
    >
      {loading ? <Spinner size={size === 'sm' ? 10 : 12} /> : icon}
      {children}
    </button>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      aria-hidden
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        border: '2px solid currentColor',
        borderTopColor: 'transparent',
        borderRadius: '50%',
        animation: 'jobos-spin 620ms linear infinite',
        flexShrink: 0,
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Score & tiers
// ---------------------------------------------------------------------------

export const TIER_COLORS: Record<MatchTier, { fg: string; bg: string }> = {
  excellent: { fg: 'var(--tier-excellent)', bg: 'var(--tier-excellent-bg)' },
  strong: { fg: 'var(--tier-strong)', bg: 'var(--tier-strong-bg)' },
  possible: { fg: 'var(--tier-possible)', bg: 'var(--tier-possible-bg)' },
  deprioritized: { fg: 'var(--tier-deprioritized)', bg: 'var(--tier-deprioritized-bg)' },
};

export function tierForScore(score: number | null): MatchTier {
  if (score === null) return 'deprioritized';
  if (score >= 85) return 'excellent';
  if (score >= 70) return 'strong';
  if (score >= 55) return 'possible';
  return 'deprioritized';
}

/**
 * A compact score chip. The number is the primary scanning target in the job
 * table, so it is monospaced for stable column width and tinted by tier.
 */
export function ScoreBadge({
  score,
  tier,
  size = 'md',
}: {
  score: number | null;
  tier?: MatchTier | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const resolved = tier ?? tierForScore(score);
  const colors = TIER_COLORS[resolved];
  const dims = {
    sm: { w: 30, h: 18, f: 'var(--text-2xs)' },
    md: { w: 36, h: 21, f: 'var(--text-xs)' },
    lg: { w: 56, h: 32, f: 'var(--text-md)' },
  }[size];

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: dims.w,
        height: dims.h,
        padding: '0 6px',
        fontFamily: 'var(--font-mono)',
        fontSize: dims.f,
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
        color: score === null ? 'var(--text-tertiary)' : colors.fg,
        background: score === null ? 'transparent' : colors.bg,
        borderRadius: 'var(--radius-md)',
        border: score === null ? '1px dashed var(--border-default)' : '1px solid transparent',
      }}
    >
      {score === null ? '—' : score}
    </span>
  );
}

/** A horizontal bar for a single scoring dimension. */
export function ScoreBar({ ratio, color = 'var(--accent)' }: { ratio: number; color?: string }) {
  return (
    <div
      style={{
        height: 4,
        background: 'var(--bg-sunken)',
        borderRadius: 'var(--radius-full)',
        overflow: 'hidden',
        minWidth: 60,
      }}
    >
      <div
        style={{
          height: '100%',
          width: `${Math.max(0, Math.min(1, ratio)) * 100}%`,
          background: color,
          borderRadius: 'var(--radius-full)',
          transition: `width var(--transition)`,
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_TONES: Record<BadgeTone, { fg: string; bg: string }> = {
  neutral: { fg: 'var(--text-secondary)', bg: 'var(--bg-raised)' },
  accent: { fg: 'var(--accent)', bg: 'var(--accent-subtle)' },
  success: { fg: 'var(--success)', bg: 'var(--success-bg)' },
  warning: { fg: 'var(--warning)', bg: 'var(--warning-bg)' },
  danger: { fg: 'var(--danger)', bg: 'var(--danger-bg)' },
  info: { fg: 'var(--info)', bg: 'var(--info-bg)' },
};

export function Badge({
  children,
  tone = 'neutral',
  title,
  mono = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  title?: string;
  mono?: boolean;
}) {
  const colors = BADGE_TONES[tone];
  return (
    <span
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 6px',
        fontSize: 'var(--text-2xs)',
        fontFamily: mono ? 'var(--font-mono)' : undefined,
        fontWeight: 500,
        letterSpacing: 0.15,
        color: colors.fg,
        background: colors.bg,
        borderRadius: 'var(--radius-sm)',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------

export function Card({
  children,
  padding = 'var(--space-5)',
  style,
}: {
  children: ReactNode;
  padding?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-lg)',
        padding,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 'var(--space-3)',
      }}
    >
      <h2
        style={{
          fontSize: 'var(--text-xs)',
          fontWeight: 600,
          letterSpacing: 0.6,
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
        }}
      >
        {children}
      </h2>
      {action}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-12) var(--space-6)',
        textAlign: 'center',
      }}
    >
      {icon ? <div style={{ opacity: 0.35, marginBottom: 4 }}>{icon}</div> : null}
      <div style={{ fontSize: 'var(--text-md)', fontWeight: 550, color: 'var(--text-primary)' }}>
        {title}
      </div>
      {description ? (
        <div
          style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--text-tertiary)',
            maxWidth: 460,
            lineHeight: 1.6,
          }}
        >
          {description}
        </div>
      ) : null}
      {action ? <div style={{ marginTop: 'var(--space-2)' }}>{action}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const inputStyle: CSSProperties = {
  width: '100%',
  padding: '5px 9px',
  fontSize: 'var(--text-sm)',
  color: 'var(--text-primary)',
  background: 'var(--bg-sunken)',
  border: '1px solid var(--border-default)',
  borderRadius: 'var(--radius-md)',
  outline: 'none',
  transition: `border-color var(--transition)`,
};

export function TextInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  disabled,
  onKeyDown,
  autoFocus,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'number' | 'url' | 'email';
  disabled?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  autoFocus?: boolean;
  ariaLabel?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      disabled={disabled}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onKeyDown={onKeyDown}
      onChange={(e) => onChange(e.target.value)}
      style={{ ...inputStyle, opacity: disabled ? 0.5 : 1 }}
    />
  );
}

export function TextArea({
  value,
  onChange,
  placeholder,
  rows = 3,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
}) {
  return (
    <textarea
      value={value}
      rows={rows}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={{
        ...inputStyle,
        resize: 'vertical',
        lineHeight: 1.55,
        fontFamily: 'var(--font-sans)',
      }}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  disabled,
  ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value as T)}
      style={{ ...inputStyle, cursor: disabled ? 'not-allowed' : 'pointer', appearance: 'auto' }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        fontSize: 'var(--text-sm)',
        color: disabled ? 'var(--text-disabled)' : 'var(--text-secondary)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        userSelect: 'none',
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{
          accentColor: 'var(--accent)',
          width: 13,
          height: 13,
          cursor: 'inherit',
          margin: 0,
        }}
      />
      {label}
    </label>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
      <label
        style={{ fontSize: 'var(--text-xs)', fontWeight: 500, color: 'var(--text-secondary)' }}
      >
        {label}
      </label>
      {children}
      {hint ? (
        <div
          style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)', lineHeight: 1.5 }}
        >
          {hint}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toggle group (filter chips)
// ---------------------------------------------------------------------------

export function ChipGroup<T extends string>({
  options,
  selected,
  onToggle,
  multi = true,
}: {
  options: { value: T; label: string; count?: number }[];
  selected: T[];
  onToggle: (value: T) => void;
  multi?: boolean;
}) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-1)' }}>
      {options.map((option) => {
        const isActive = selected.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onToggle(option.value)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '3px 8px',
              fontSize: 'var(--text-xs)',
              fontWeight: 500,
              color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
              background: isActive ? 'var(--accent-subtle)' : 'transparent',
              border: `1px solid ${isActive ? 'var(--accent-border)' : 'var(--border-default)'}`,
              borderRadius: 'var(--radius-full)',
              cursor: 'pointer',
              transition: `all var(--transition)`,
            }}
            title={multi ? undefined : 'Only one may be active'}
          >
            {option.label}
            {option.count !== undefined ? (
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 'var(--text-2xs)',
                  opacity: 0.65,
                }}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

export function Callout({
  tone = 'info',
  title,
  children,
}: {
  tone?: BadgeTone;
  title?: string;
  children: ReactNode;
}) {
  const colors = BADGE_TONES[tone];
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-1)',
        padding: 'var(--space-3) var(--space-4)',
        background: colors.bg,
        border: `1px solid ${colors.fg}22`,
        borderRadius: 'var(--radius-md)',
        fontSize: 'var(--text-sm)',
        color: 'var(--text-secondary)',
        lineHeight: 1.6,
      }}
    >
      {title ? <div style={{ fontWeight: 600, color: colors.fg }}>{title}</div> : null}
      {children}
    </div>
  );
}

export interface ToastMessage {
  id: number;
  tone: BadgeTone;
  text: string;
}

export function Toaster({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      style={{
        position: 'fixed',
        right: 'var(--space-5)',
        bottom: 'var(--space-5)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-2)',
        zIndex: 1000,
        maxWidth: 380,
      }}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          onClick={() => onDismiss(toast.id)}
          style={{
            padding: 'var(--space-3) var(--space-4)',
            background: 'var(--bg-overlay)',
            border: `1px solid ${BADGE_TONES[toast.tone].fg}44`,
            borderLeft: `3px solid ${BADGE_TONES[toast.tone].fg}`,
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-lg)',
            fontSize: 'var(--text-sm)',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            animation: 'jobos-slide-in 160ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {toast.text}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 900,
        padding: 'var(--space-6)',
        backdropFilter: 'blur(2px)',
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          width,
          maxWidth: '100%',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-overlay)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-lg)',
          animation: 'jobos-scale-in 140ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 'var(--space-4) var(--space-5)',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <h2 style={{ fontSize: 'var(--text-md)', fontWeight: 600 }}>{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} title="Close">
            ✕
          </Button>
        </div>
        <div style={{ padding: 'var(--space-5)', overflowY: 'auto', flex: 1 }}>{children}</div>
        {footer ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 'var(--space-2)',
              padding: 'var(--space-4) var(--space-5)',
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function Stat({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: BadgeTone;
  hint?: string;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          textTransform: 'uppercase',
          letterSpacing: 0.6,
          color: 'var(--text-tertiary)',
          fontWeight: 600,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 'var(--text-2xl)',
          fontWeight: 600,
          fontVariantNumeric: 'tabular-nums',
          lineHeight: 1.15,
          color: tone ? BADGE_TONES[tone].fg : 'var(--text-primary)',
        }}
      >
        {value}
      </div>
      {hint ? (
        <div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}>{hint}</div>
      ) : null}
    </div>
  );
}

/** A keyboard hint, e.g. <Kbd>J</Kbd>. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 17,
        height: 17,
        padding: '0 4px',
        fontFamily: 'var(--font-mono)',
        fontSize: 'var(--text-2xs)',
        color: 'var(--text-tertiary)',
        background: 'var(--bg-raised)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-sm)',
        lineHeight: 1,
      }}
    >
      {children}
    </kbd>
  );
}

export function Divider({ vertical = false }: { vertical?: boolean }) {
  return (
    <div
      style={
        vertical
          ? { width: 1, alignSelf: 'stretch', background: 'var(--border-subtle)' }
          : { height: 1, width: '100%', background: 'var(--border-subtle)' }
      }
    />
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <span title={label}>{children}</span>;
}

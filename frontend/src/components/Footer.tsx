import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ProhoriMark, ProhoriWordmark } from './ProhoriLogo';

const FOOTER_NAV = [
  { to: '/', label: 'Overview' },
  { to: '/incidents', label: 'Incidents' },
  { to: '/secureai', label: 'SecureAI' },
  { to: '/knowledge', label: 'Knowledge Grid' },
  { to: '/approvals', label: 'Approvals' },
  { to: '/audit', label: 'Audit' },
] as const;

const CURRENT_YEAR = new Date().getFullYear();

interface FooterProps {
  /** Centers inner content to match standalone layouts such as the sign-in screen. */
  contained?: boolean;
}

export const Footer: React.FC<FooterProps> = ({ contained = false }) => {
  const { isAuthenticated } = useAuth();

  return (
    <footer
      aria-label="Site footer"
      className="shrink-0 border-t border-line bg-surface text-ink-muted"
    >
      <div
        className={`flex flex-col gap-4 py-5 ${
          contained ? 'mx-auto w-full max-w-[1120px] px-4 sm:px-6' : 'px-5 lg:px-8'
        }`}
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          {/* Brand summary */}
          <div className="flex min-w-0 items-center gap-3">
            <ProhoriMark size={28} decorative />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <ProhoriWordmark height={18} showSubtitle={false} />
                <span className="hidden text-ink-faint sm:inline" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-ink-faint">
                  Bangladesh Flood &amp; Infrastructure Operations
                </span>
              </div>
            </div>
          </div>

          {/* Quick links (shown when signed in) */}
          {isAuthenticated && (
            <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {FOOTER_NAV.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="ring-focus text-xs font-medium text-ink-muted transition-colors hover:text-accent"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          )}
        </div>

        {/* Bottom metadata bar */}
        <div className="flex flex-col gap-2 border-t border-line pt-3.5 text-xs text-ink-faint sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex items-center gap-1.5 text-ink-muted">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            Human-in-the-loop governance &amp; SHA-256 audit chain
          </span>

          <span>© {CURRENT_YEAR} Prohori BD</span>
        </div>
      </div>
    </footer>
  );
};

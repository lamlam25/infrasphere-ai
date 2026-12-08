import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  AlertTriangle,
  ShieldCheck,
  BookOpen,
  Users,
  Activity,
  CheckSquare,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';

interface NavItem {
  path: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    heading: 'Monitor',
    items: [
      { path: '/', label: 'Overview & Map', icon: LayoutDashboard },
      { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
    ],
  },
  {
    heading: 'Intelligence',
    items: [
      { path: '/secureai', label: 'SecureAI', icon: ShieldCheck },
      { path: '/knowledge', label: 'Knowledge Grid', icon: BookOpen },
      { path: '/workforce', label: 'WorkforceOS', icon: Users },
    ],
  },
  {
    heading: 'Governance',
    items: [
      { path: '/agentops', label: 'AgentOps', icon: Activity },
      { path: '/approvals', label: 'Approvals', icon: CheckSquare },
      { path: '/audit', label: 'Audit', icon: Lock },
    ],
  },
];

const COLLAPSE_KEY = 'infrasphere_sidebar_collapsed';

export const Sidebar: React.FC = () => {
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  });

  useEffect(() => {
    window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  return (
    <aside
      className={`sticky top-0 flex h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] ${
        collapsed ? 'w-[68px]' : 'w-64'
      }`}
    >
      {/* Brand */}
      <div
        className={`flex h-16 shrink-0 items-center border-b border-line ${
          collapsed ? 'justify-center px-2' : 'gap-3 px-5'
        }`}
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-sm font-bold text-accent-ink">
          PB
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-base font-bold tracking-tight text-ink">Prohori BD</div>
            <div className="truncate text-xs font-medium text-ink-faint">Infrastructure operations</div>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.heading} className="mb-5 last:mb-0">
            {!collapsed && (
              <div className="eyebrow mb-2 px-2">{group.heading}</div>
            )}
            {collapsed && <div className="mx-2 mb-2 h-px bg-line" aria-hidden="true" />}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.path}>
                    <NavLink
                      to={item.path}
                      end={item.path === '/'}
                      title={collapsed ? item.label : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        `flex items-center rounded-lg text-sm font-medium transition-colors ${
                          collapsed ? 'h-11 w-full justify-center' : 'h-11 gap-3 px-3'
                        } ${
                          isActive
                            ? 'bg-accent-soft text-accent'
                            : 'text-ink-muted hover:bg-surface-raised hover:text-ink'
                        }`
                      }
                    >
                      <Icon className="h-5 w-5 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Collapse toggle */}
      <div className="border-t border-line p-3">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={`btn btn-ghost w-full ${collapsed ? 'px-0' : 'justify-start gap-3 px-3'}`}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-5 w-5" />
          ) : (
            <>
              <PanelLeftClose className="h-5 w-5" />
              <span className="text-sm">Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
};

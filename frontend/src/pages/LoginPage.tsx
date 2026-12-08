import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Lock, Mail, User, UserPlus } from 'lucide-react';
import { AboutPopover, StatusPill } from '../components/ui';
import { errorMessage } from '../lib/format';

/* ---------------------------------------------------------------------------
 * Demo accounts seeded by the backend. Clicking one only fills the form;
 * the operator still has to press "Sign in".
 * ------------------------------------------------------------------------- */
const DEMO_ACCOUNTS: { email: string; password: string; role: string; scope: string }[] = [
  { email: 'manager@infrasphere.bd', password: 'Demo1234!', role: 'Operations manager', scope: 'Full governance' },
  { email: 'analyst@infrasphere.bd', password: 'Demo1234!', role: 'Infrastructure analyst', scope: 'Investigations' },
  { email: 'admin@infrasphere.bd', password: 'Demo1234!', role: 'System administrator', scope: 'Security and policies' },
];

/** Input with a leading icon, using the shared `field` style. */
const IconField: React.FC<
  React.InputHTMLAttributes<HTMLInputElement> & { icon: React.ReactNode; id: string; label: string }
> = ({ icon, id, label, ...inputProps }) => (
  <div>
    <label htmlFor={id} className="field-label">
      {label}
    </label>
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden="true">
        {icon}
      </span>
      {/* .field is unlayered CSS and would beat a pl-* utility, so the icon gap is set inline. */}
      <input id={id} className="field" style={{ paddingLeft: '2.5rem', fontSize: '1rem' }} {...inputProps} />
    </div>
  </div>
);

export const LoginPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'signin' | 'register'>('signin');

  // Sign in state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Register state
  const [regFullName, setRegFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regRole, setRegRole] = useState('analyst');

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const { login, register } = useAuth();
  const navigate = useNavigate();

  const switchTab = (tab: 'signin' | 'register') => {
    setActiveTab(tab);
    setError(null);
    setSuccessMsg(null);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);
    try {
      await login(email.trim(), password);
      navigate('/');
    } catch (err) {
      setError(errorMessage(err, 'Sign in failed. Check the email and password and try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (regPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    setIsLoading(true);
    try {
      await register(regEmail.trim(), regPassword, regFullName.trim(), regRole);
      setSuccessMsg('Account created. Opening the control room…');
      setTimeout(() => {
        navigate('/');
      }, 700);
    } catch (err) {
      setError(errorMessage(err, 'Could not create the account. This email may already be registered.'));
    } finally {
      setIsLoading(false);
    }
  };

  // Fills the sign-in form only; does not submit.
  const handleFillCredentials = (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError(null);
    setSuccessMsg(`Filled in ${demoEmail}. Select "Sign in" to continue.`);
  };

  const tabClass = (tab: 'signin' | 'register') =>
    `flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors ${
      activeTab === tab ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
    }`;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <div className="mx-auto grid min-h-screen w-full max-w-[1120px] items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_minmax(0,460px)] lg:gap-16">
        {/* Left: brand and a short plain description */}
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-accent text-base font-bold text-accent-ink">
              PB
            </div>
            <div className="min-w-0">
              <div className="text-xl font-bold tracking-tight text-ink">Prohori BD</div>
              <div className="text-sm font-medium text-ink-faint">Infrastructure operations</div>
            </div>
          </div>

          <div className="max-w-xl">
            <h1 className="text-3xl font-bold tracking-tight text-ink">Flood and infrastructure control room</h1>
            <p className="mt-3 text-base leading-relaxed text-ink-muted">
              Track incidents and river gauges across Bangladesh, investigate with AI agents, and keep every
              recommended action behind a human approval with an audit trail.
            </p>
          </div>
        </div>

        {/* Right: sign in / register */}
        <div className="panel w-full p-6 sm:p-7">
          <div role="tablist" aria-label="Account" className="mb-6 flex gap-1 rounded-xl border border-line bg-surface-sunken p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'signin'}
              onClick={() => switchTab('signin')}
              className={tabClass('signin')}
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'register'}
              onClick={() => switchTab('register')}
              className={tabClass('register')}
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Create account
            </button>
          </div>

          {/* Feedback */}
          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-3 rounded-xl border border-status-bad/40 bg-status-bad-soft px-4 py-3 text-sm text-ink"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-bad" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div
              role="status"
              className="mb-5 flex items-start gap-3 rounded-xl border border-status-good/40 bg-status-good-soft px-4 py-3 text-sm text-ink"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-good" aria-hidden="true" />
              <span>{successMsg}</span>
            </div>
          )}

          {activeTab === 'signin' && (
            <div>
              <h2 className="section-title">Sign in</h2>
              <p className="meta-text mt-1 mb-5">Use your operator email and password.</p>

              <form onSubmit={handleSignIn} className="space-y-4">
                <IconField
                  id="login-email"
                  label="Email"
                  icon={<Mail className="h-4 w-4" />}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="manager@infrasphere.bd"
                  required
                  autoComplete="username"
                />
                <IconField
                  id="login-password"
                  label="Password"
                  icon={<Lock className="h-4 w-4" />}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  required
                  autoComplete="current-password"
                />
                <button type="submit" disabled={isLoading} className="btn btn-primary w-full">
                  {isLoading ? 'Signing in…' : 'Sign in'}
                  {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </form>

              {/* Demo accounts: fill the form only */}
              <div className="mt-7 border-t border-line pt-5">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-ink">Demo accounts</h3>
                  <p className="meta-text mt-1">
                    Select one to fill the form, then press Sign in. All use the password{' '}
                    <code className="text-ink">Demo1234!</code>
                  </p>
                </div>
                <ul className="flex flex-col gap-2">
                  {DEMO_ACCOUNTS.map((acct) => (
                    <li key={acct.email}>
                      <button
                        type="button"
                        onClick={() => handleFillCredentials(acct.email, acct.password)}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-surface-raised ${
                          email === acct.email ? 'border-accent/60 bg-surface-raised' : 'border-line bg-surface-sunken'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink">
                            {acct.role} <span className="font-normal text-ink-muted">· {acct.scope}</span>
                          </span>
                          <span className="block truncate font-mono text-xs text-ink-faint">{acct.email}</span>
                        </span>
                        {email === acct.email ? (
                          <StatusPill tone="accent" label="Filled" />
                        ) : (
                          <span className="shrink-0 text-sm font-medium text-accent">Fill</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {activeTab === 'register' && (
            <div>
              <h2 className="section-title">Create an operator account</h2>
              <p className="meta-text mt-1 mb-5">You will be signed in right after the account is created.</p>

              <form onSubmit={handleRegister} className="space-y-4">
                <IconField
                  id="reg-name"
                  label="Full name"
                  icon={<User className="h-4 w-4" />}
                  type="text"
                  value={regFullName}
                  onChange={(e) => setRegFullName(e.target.value)}
                  placeholder="Dr. Tanvir Ahmed"
                  required
                  autoComplete="name"
                />
                <IconField
                  id="reg-email"
                  label="Work email"
                  icon={<Mail className="h-4 w-4" />}
                  type="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="tanvir@pwd.gov.bd"
                  required
                  autoComplete="email"
                />
                <IconField
                  id="reg-password"
                  label="Password"
                  icon={<Lock className="h-4 w-4" />}
                  type="password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
                <div>
                  <label htmlFor="reg-role" className="field-label">
                    Role
                  </label>
                  <select
                    id="reg-role"
                    value={regRole}
                    onChange={(e) => setRegRole(e.target.value)}
                    className="field"
                    style={{ fontSize: '1rem' }}
                  >
                    <option value="analyst">Infrastructure analyst (assessments and knowledge queries)</option>
                    <option value="manager">Operations manager (incident response and approvals)</option>
                    <option value="field_coordinator">Field coordinator (dispatch and team tracking)</option>
                    <option value="ai_auditor">AI auditor (model governance and safety audits)</option>
                  </select>
                </div>
                <button type="submit" disabled={isLoading} className="btn btn-primary w-full">
                  {isLoading ? 'Creating account…' : 'Create account'}
                  {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </form>
            </div>
          )}

          <div className="mt-6 flex justify-end border-t border-line pt-4">
            <AboutPopover label="About Prohori BD" title="About Prohori BD">
              <p>
                Access is role-based (RBAC). Sessions use signed JWT tokens over TLS. Each role sees only the
                pages and actions it is allowed to use.
              </p>
              <p>AI answers and recommendations are generated by the gpt-oss-120b model on Groq.</p>
            </AboutPopover>
          </div>
        </div>
      </div>
    </div>
  );
};

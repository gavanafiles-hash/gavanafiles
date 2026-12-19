import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Cloud,
  Eye,
  EyeOff,
  Lock,
  Moon,
  Orbit,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
} from "lucide-react";

const SESSION_KEY = "rebanova_auth_session";
const LOCKOUT_KEY = "gavana_login_lockout_v1";

// Recommended: configure VITE_ADMIN_USERNAME and VITE_ADMIN_PASSWORD in your environment variables
const FALLBACK_USERNAME = "admin";
const FALLBACK_PASSWORD = "rebanova";
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000; // 60s temporary lockout after 5 failed attempts

interface LockoutState {
  failedAttempts: number;
  lockedUntil: number;
}

function readLockoutState(): LockoutState {
  try {
    const raw = window.sessionStorage.getItem(LOCKOUT_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw);
    return {
      failedAttempts: Number(parsed?.failedAttempts) || 0,
      lockedUntil: Number(parsed?.lockedUntil) || 0,
    };
  } catch {
    return { failedAttempts: 0, lockedUntil: 0 };
  }
}

function writeLockoutState(state: LockoutState) {
  try {
    window.sessionStorage.setItem(LOCKOUT_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function createSessionToken(username: string): string {
  const payload = `${username}:${Date.now()}:${Math.random().toString(36).slice(2, 12)}`;
  try {
    return window.btoa(unescape(encodeURIComponent(payload)));
  } catch {
    return payload;
  }
}

export default function HomePage() {
  const navigate = useNavigate();

  // White Astro theme by default (false = white, true = dark)
  const [darkMode, setDarkMode] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [remainingSec, setRemainingSec] = useState(0);

  useEffect(() => {
    const updateCountdown = () => {
      const state = readLockoutState();
      const now = Date.now();
      if (state.lockedUntil > now) {
        setRemainingSec(Math.ceil((state.lockedUntil - now) / 1000));
      } else {
        setRemainingSec(0);
      }
    };

    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const now = Date.now();
    const lockState = readLockoutState();
    if (lockState.lockedUntil > now) {
      const secs = Math.ceil((lockState.lockedUntil - now) / 1000);
      setRemainingSec(secs);
      setErrorMsg(
        `Too many failed attempts. Please wait ${secs}s before trying again.`
      );
      return;
    }

    setErrorMsg("");
    setSubmitting(true);

    const cleanUser = username.trim();
    const expectedUser =
      (import.meta.env?.VITE_ADMIN_USERNAME as string | undefined)?.trim() ||
      FALLBACK_USERNAME;
    const expectedPass =
      (import.meta.env?.VITE_ADMIN_PASSWORD as string | undefined) ||
      FALLBACK_PASSWORD;

    const isUserValid = cleanUser.length > 0 && cleanUser === expectedUser;
    const isPassValid = password.length > 0 && password === expectedPass;

    if (isUserValid && isPassValid) {
      writeLockoutState({ failedAttempts: 0, lockedUntil: 0 });
      const nextSession = {
        username: cleanUser,
        token: createSessionToken(cleanUser),
        loggedInAt: new Date().toISOString(),
      };
      try {
        window.localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      } catch {
        // ignore storage errors
      }
      setPassword("");
      setSubmitting(false);
      navigate("/r2-drive", { replace: true });
      return;
    }

    const nextAttempts = lockState.failedAttempts + 1;
    if (nextAttempts >= MAX_ATTEMPTS) {
      const lockedUntil = now + LOCKOUT_MS;
      writeLockoutState({ failedAttempts: 0, lockedUntil });
      setRemainingSec(Math.ceil(LOCKOUT_MS / 1000));
      setPassword("");
      setErrorMsg(
        `Too many failed attempts (${MAX_ATTEMPTS}). Login temporarily locked for ${Math.ceil(LOCKOUT_MS / 1000)} seconds.`
      );
    } else {
      writeLockoutState({ failedAttempts: nextAttempts, lockedUntil: 0 });
      const left = MAX_ATTEMPTS - nextAttempts;
      setPassword("");
      setErrorMsg(
        `Invalid username or password. ${left} ${left === 1 ? "attempt" : "attempts"} remaining.`
      );
    }

    setSubmitting(false);
  };

  const isLocked = remainingSec > 0;

  return (
    <div
      className={`astro-shell min-h-screen relative overflow-hidden flex flex-col justify-between p-4 sm:p-6 transition-colors duration-300 ${
        darkMode
          ? "bg-[#060813] text-slate-100"
          : "astro-light bg-[#f5f7ff] text-slate-900"
      }`}
    >
      {/* Astro Cosmic Grid & Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className={`absolute -top-32 left-1/2 -translate-x-1/2 w-[42rem] h-[22rem] rounded-full blur-3xl opacity-35 ${
            darkMode
              ? "bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-500"
              : "bg-gradient-to-r from-indigo-300 via-violet-300 to-sky-200"
          }`}
        />
        <div
          className="absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage: darkMode
              ? "radial-gradient(rgba(148, 163, 184, 0.45) 1px, transparent 1px)"
              : "radial-gradient(rgba(79, 70, 229, 0.25) 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
      </div>

      {/* Astro Top Bar */}
      <header className="relative z-10 flex items-center justify-between max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
            <Orbit className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm sm:text-base tracking-tight">
                Gavana Films
              </span>
              <span
                className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                  darkMode
                    ? "bg-indigo-950/80 border-indigo-500/30 text-indigo-300"
                    : "bg-indigo-50 border-indigo-200 text-indigo-700"
                }`}
              >
                Astro Vault
              </span>
            </div>
            <p
              className={`text-[11px] ${
                darkMode ? "text-slate-400" : "text-slate-500"
              }`}
            >
              R2 Control Gate
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setDarkMode((d) => !d)}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer backdrop-blur ${
            darkMode
              ? "bg-slate-900/80 border-slate-800 text-slate-200 hover:border-indigo-500/60"
              : "bg-white/85 border-slate-200 text-slate-700 hover:border-indigo-400"
          }`}
        >
          {darkMode ? (
            <>
              <Sun className="w-4 h-4 text-amber-400" />
              <span>White Theme</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-indigo-600" />
              <span>Dark Theme</span>
            </>
          )}
        </button>
      </header>

      {/* Main Astro Auth Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center py-8">
        <form
          onSubmit={handleLogin}
          className={`astro-card w-full max-w-md rounded-3xl border p-6 sm:p-8 space-y-5 backdrop-blur-xl transition-all duration-300 ${
            darkMode
              ? "bg-slate-900/80 border-slate-800/90 shadow-2xl shadow-indigo-950/40"
              : "bg-white/90 border-slate-200/90 shadow-xl shadow-indigo-900/5"
          }`}
        >
          <div className="space-y-2 text-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-indigo-500/10 text-indigo-500 border border-indigo-500/20">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Protected Access</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Gavana Films Login
            </h1>
            <p
              className={`text-xs ${
                darkMode ? "text-slate-400" : "text-slate-500"
              }`}
            >
              Sign in with authorized credentials to access R2 Drive.
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className={`text-xs font-medium p-3.5 rounded-2xl border ${
                darkMode
                  ? "text-rose-300 bg-rose-950/60 border-rose-500/30"
                  : "text-rose-700 bg-rose-50 border-rose-200"
              }`}
            >
              {errorMsg}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              className={`text-xs font-semibold block ${
                darkMode ? "text-slate-300" : "text-slate-700"
              }`}
            >
              Username
            </label>
            <div className="relative">
              <User
                className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                  darkMode ? "text-slate-400" : "text-slate-400"
                }`}
              />
              <input
                type="text"
                required
                disabled={isLocked || submitting}
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username"
                className={`astro-input w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm outline-none transition ${
                  darkMode
                    ? "bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                    : "bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15"
                }`}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              className={`text-xs font-semibold block ${
                darkMode ? "text-slate-300" : "text-slate-700"
              }`}
            >
              Password
            </label>
            <div className="relative">
              <Lock
                className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                  darkMode ? "text-slate-400" : "text-slate-400"
                }`}
              />
              <input
                type={showPassword ? "text" : "password"}
                required
                disabled={isLocked || submitting}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`astro-input w-full pl-10 pr-10 py-2.5 rounded-xl border text-sm outline-none transition ${
                  darkMode
                    ? "bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                    : "bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15"
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className={`p-1.5 rounded-lg absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer ${
                  darkMode
                    ? "text-slate-400 hover:text-slate-200"
                    : "text-slate-500 hover:text-slate-800"
                }`}
                title={showPassword ? "Hide password" : "Show password"}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || isLocked}
            className="astro-btn-primary w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 hover:from-indigo-500 hover:via-violet-500 hover:to-cyan-500 active:scale-[0.99] text-white text-sm font-bold shadow-lg shadow-indigo-600/25 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLocked
              ? `Locked (${remainingSec}s)`
              : submitting
              ? "Verifying..."
              : "Launch R2 Drive"}
          </button>

          <div
            className={`pt-2 border-t flex items-center justify-between text-[11px] ${
              darkMode
                ? "border-slate-800 text-slate-400"
                : "border-slate-200/80 text-slate-500"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Brute-force guard active</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Cloud className="w-3.5 h-3.5 text-indigo-400" />
              <span>R2 • files</span>
            </span>
          </div>
        </form>
      </main>

      <footer
        className={`relative z-10 text-center text-[11px] ${
          darkMode ? "text-slate-500" : "text-slate-500"
        }`}
      >
        Gavana Films • &amp; R2 Storage
      </footer>
    </div>
  );
}

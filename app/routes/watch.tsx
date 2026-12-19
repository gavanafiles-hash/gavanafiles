import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Home,
  Loader2,
  Moon,
  Play,
  Sun,
} from "lucide-react";

const R2_PUBLIC_BASE =
  "https://pub-c387041a822e4664b8dc01bcae9910c7.r2.dev";
const GAVANA_HOME_URL = "https://gavanafilms.com/";

function resolveMediaSource(rawParam: string): {
  streamUrl: string;
  objectKey: string;
  title: string;
} {
  const cleaned = String(rawParam || "").trim();
  if (!cleaned) {
    return { streamUrl: "", objectKey: "", title: "Gavana Films" };
  }

  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    decoded = cleaned;
  }

  if (/^https?:\/\//i.test(decoded)) {
    try {
      const parsedUrl = new URL(decoded);
      const pathnameKey = parsedUrl.pathname.replace(/^\/+/, "");
      const lastSeg = pathnameKey.split("/").pop() || "Video";
      const cleanTitle = lastSeg.replace(/^\d+_/, "") || lastSeg;
      return {
        streamUrl: decoded,
        objectKey: pathnameKey,
        title: cleanTitle,
      };
    } catch {
      return {
        streamUrl: decoded,
        objectKey: "",
        title: "Video",
      };
    }
  }

  const normalizedKey = decoded.replace(/^\/+/, "");
  const lastSeg = normalizedKey.split("/").pop() || "Video";
  const cleanTitle = lastSeg.replace(/^\d+_/, "") || lastSeg;

  return {
    streamUrl: `${R2_PUBLIC_BASE.replace(/\/+$/, "")}/${normalizedKey}`,
    objectKey: normalizedKey,
    title: cleanTitle,
  };
}

export default function WatchRoute() {
  const [searchParams] = useSearchParams();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [darkMode, setDarkMode] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  const rawSource =
    searchParams.get("v") ||
    searchParams.get("key") ||
    searchParams.get("url") ||
    "";

  const media = useMemo(() => resolveMediaSource(rawSource), [rawSource]);

  useEffect(() => {
    setHasStarted(false);
    document.title = media.title
      ? `${media.title} — Gavana Films`
      : "Gavana Films";
  }, [media.title, media.streamUrl]);

  const handlePlayClick = () => {
    setHasStarted(true);
    window.requestAnimationFrame(() => {
      const el = videoRef.current;
      if (el) {
        el.play().catch(() => {
          // If browser blocks immediate play, controls remain ready
        });
      }
    });
  };

  const handleCopyPlainLink = async () => {
    const shareTarget =
      typeof window !== "undefined" ? window.location.href : "";
    if (!shareTarget) return;
    try {
      await navigator.clipboard.writeText(shareTarget);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadVideo = () => {
    if (!media.streamUrl && !media.objectKey) return;
    setDownloading(true);
    setDownloadError("");

    try {
      const downloadEndpoint = media.objectKey
        ? `/api/download?key=${encodeURIComponent(media.objectKey)}&filename=${encodeURIComponent(media.title || "video.mp4")}`
        : `/api/download?url=${encodeURIComponent(media.streamUrl)}&filename=${encodeURIComponent(media.title || "video.mp4")}`;

      const link = document.createElement("a");
      link.href = downloadEndpoint;
      link.setAttribute("download", media.title || "video.mp4");
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err: any) {
      setDownloadError(
        err?.message || "Byanze gutangiza download. Gerageza nanone."
      );
    } finally {
      window.setTimeout(() => setDownloading(false), 1200);
    }
  };

  const shellClass = darkMode
    ? "bg-slate-950 text-slate-100"
    : "bg-slate-100 text-slate-900";
  const barClass = darkMode
    ? "bg-slate-900/95 border-slate-800"
    : "bg-white/95 border-slate-200";
  const cardClass = darkMode
    ? "bg-slate-900 border-slate-800 shadow-2xl shadow-black/50"
    : "bg-white border-slate-200 shadow-xl shadow-slate-200/70";
  const mutedClass = darkMode ? "text-slate-400" : "text-slate-500";
  const secondaryBtnClass = darkMode
    ? "bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700"
    : "bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200";

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors ${shellClass}`}
    >
      <header
        className={`h-14 sm:h-16 border-b px-3 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-20 backdrop-blur ${barClass}`}
      >
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Film className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm sm:text-base tracking-tight truncate">
              Gavana Films
            </span>
          </div>

          <a
            href={GAVANA_HOME_URL}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition shrink-0 ${secondaryBtnClass}`}
          >
            <Home className="w-3.5 h-3.5 text-blue-500" />
            <span>Home</span>
          </a>
        </div>

        <button
          type="button"
          onClick={() => setDarkMode((d) => !d)}
          className={`p-2 rounded-xl border transition cursor-pointer shrink-0 ${secondaryBtnClass}`}
          title="Toggle theme"
          aria-label="Toggle theme"
        >
          {darkMode ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-blue-600" />
          )}
        </button>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-3 sm:p-6 space-y-4 sm:space-y-5">
        {!media.streamUrl ? (
          <div
            className={`rounded-2xl sm:rounded-3xl border p-6 sm:p-10 text-center space-y-3 ${cardClass}`}
          >
            <div className="w-12 h-12 rounded-2xl bg-blue-600/15 text-blue-600 flex items-center justify-center mx-auto">
              <Film className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold">Gavana Films</h1>
            <p className={`text-xs max-w-md mx-auto ${mutedClass}`}>
              Nta video yatoranyijwe. Fungura <strong>/watch?v=...</strong> ufite
              link cyangwa key ya video kugira ngo uyirebe cyangwa uyikuremo.
            </p>
          </div>
        ) : (
          <div
            className={`rounded-2xl sm:rounded-3xl overflow-hidden border ${cardClass}`}
          >
            {/* Video Player: ntiyifungura mpaka uyikanzeho (Fast on Mobile & Desktop) */}
            <div className="relative bg-black aspect-video w-full flex items-center justify-center overflow-hidden">
              {hasStarted ? (
                <video
                  ref={videoRef}
                  key={media.streamUrl}
                  src={media.streamUrl}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <button
                  type="button"
                  onClick={handlePlayClick}
                  className="group relative w-full h-full flex flex-col items-center justify-center gap-3 sm:gap-4 bg-gradient-to-b from-slate-900 via-slate-950 to-black text-white cursor-pointer px-4"
                  aria-label={`Play ${media.title}`}
                >
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-blue-600 group-hover:bg-blue-500 group-active:scale-95 transition-all flex items-center justify-center shadow-2xl shadow-blue-600/40 ring-4 ring-white/10">
                    <Play className="w-7 h-7 sm:w-9 sm:h-9 fill-white text-white ml-1" />
                  </div>
                  <div className="text-center space-y-1 max-w-md">
                    <p className="text-sm sm:text-base font-bold line-clamp-2">
                      {media.title}
                    </p>
                    <p className="text-[11px] sm:text-xs text-slate-300 font-medium">
                      Kanda hano urebe video
                    </p>
                  </div>
                </button>
              )}
            </div>

            {/* Info + Action Buttons (Responsive Mobile & Computer) */}
            <div className="p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <h1 className="text-base sm:text-xl font-bold break-words leading-snug">
                  {media.title}
                </h1>
                {media.objectKey && (
                  <p className={`text-[11px] sm:text-xs truncate ${mutedClass}`}>
                    {media.objectKey}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDownloadVideo}
                  className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 px-5 py-3 sm:py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-[0.98] disabled:opacity-60 text-white text-xs sm:text-sm font-bold shadow-sm transition cursor-pointer"
                >
                  {downloading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{downloading ? "Downloading..." : "Download"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyPlainLink}
                  className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${secondaryBtnClass}`}
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-500" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>

                <a
                  href={media.streamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition ${secondaryBtnClass}`}
                  title="Open direct stream"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Stream</span>
                </a>
              </div>
            </div>

            {downloadError && (
              <div className="px-4 sm:px-6 pb-4 sm:pb-5">
                <p className="text-xs font-medium text-rose-500">
                  {downloadError}
                </p>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

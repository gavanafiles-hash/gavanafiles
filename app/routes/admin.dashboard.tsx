import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { AdminShell } from "~/components/AdminShell";
import { createClient } from "@supabase/supabase-js";

// 1. PROJECT YA KERA (Gusoma gusa)
const SUPABASE_OLD_URL = "https://erlodtwgrvzugzjdakfq.supabase.co";
const SUPABASE_OLD_KEY = "sb_publishable_GBQqAF7dV4FukTFqKzkXdA_x3QX93sy";
export const supabaseOld = createClient(SUPABASE_OLD_URL, SUPABASE_OLD_KEY);

// 2. PROJECT NSHYA (Gusoma no kwandikaho / Upload)
const SUPABASE_NEW_URL = "https://iesscgeoxjvmzzopxwco.supabase.co";
const SUPABASE_NEW_KEY = "sb_publishable_tPaxXV8bMtVuliwbCU3RHg_WO3amkh2";
export const supabaseNew = createClient(SUPABASE_NEW_URL, SUPABASE_NEW_KEY);

const FALLBACK_POSTER = "/og-banner.png";

interface StagedFile {
  name: string;
  file: File;
  status: "pending" | "uploading" | "waiting_prev" | "completed" | "error";
  progressText: string;
  progressPercent: number;
}

interface MediaItem {
  id: string;
  title: string;
  type: "movie" | "series";
  folder_category: string;
  translator: string;
  downloads_count: number;
  episodes_data: { name: string; url: string }[];
  created_at: string;
}

function slugifySegment(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function composeR2FolderPath(params: {
  mediaType: "movie" | "series";
  year: string;
  folderName: string;
  translator: string;
  subFolder: string;
}): string {
  const segments = [
    "files",
    slugifySegment(params.mediaType) || "series",
    slugifySegment(params.year) || String(new Date().getFullYear()),
    slugifySegment(params.folderName) || "general",
    slugifySegment(params.translator),
    slugifySegment(params.subFolder),
  ].filter(Boolean);
  return segments.join("/");
}

export default function AdminDashboard() {
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    fetch("/api/admin/session", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((session) => {
        if (!active) return;
        if (!session?.authenticated) navigate("/admin");
        else fetchMediaList();
      })
      .catch(() => {
        if (active) navigate("/admin");
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/logout", { method: "POST", credentials: "include" });
    } finally {
      navigate("/admin");
    }
  };

  const [categories, setCategories] = useState<string[]>([
    "america",
    "Action",
    "Sci-Fi",
    "Chinese",
    "Korea",
    "Drama",
    "Romance",
    "Animation",
  ]);
  const [newCat, setNewCat] = useState("");

  const [translators, setTranslators] = useState<string[]>([
    "sanka",
    "Rocky",
    "Sankara",
    "Perfect",
    "Siniya",
    "Sikov",
    "Gaheza",
    "Junior Giti",
    "B the Great",
  ]);
  const [newTranslator, setNewTranslator] = useState("");

  const [formData, setFormData] = useState({
    title: "",
    type: "series" as "movie" | "series",
    folderCategory: "america",
    translator: "sanka",
    subFolder: "movie",
    rating: "8.5",
    year: new Date().getFullYear().toString(),
    posterUrl: "",
    trailerUrl: "",
    synopsis: "",
  });

  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [overallProgress, setOverallProgress] = useState("");
  const [notification, setNotification] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const [pausedIndices, setPausedIndices] = useState<number[]>([]);
  const pausedIndicesRef = useRef<number[]>([]);
  const xhrRefs = useRef<{ [key: number]: XMLHttpRequest }>({});
  const completedSetRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    pausedIndicesRef.current = pausedIndices;
  }, [pausedIndices]);

  const targetR2FolderPath = useMemo(
    () =>
      composeR2FolderPath({
        mediaType: formData.type,
        year: formData.year,
        folderName: formData.folderCategory,
        translator: formData.translator,
        subFolder: formData.subFolder,
      }),
    [
      formData.type,
      formData.year,
      formData.folderCategory,
      formData.translator,
      formData.subFolder,
    ]
  );

  // Kurura amakuru muri za databases zombi kugira ngo zose zigaragare muri admin
  const fetchMediaList = async () => {
    const [oldRes, newRes] = await Promise.all([
      supabaseOld.from("media").select("*").order("created_at", { ascending: false }),
      supabaseNew.from("media").select("*").order("created_at", { ascending: false }),
    ]);

    const combined = [...(newRes.data || []), ...(oldRes.data || [])];
    const unique = Array.from(
      new Map(combined.map((item) => [item.id, item])).values()
    ) as MediaItem[];
    setMediaList(unique);
  };

  const handleTitleChange = (val: string) => {
    setFormData({ ...formData, title: val });
    if (!val.trim()) {
      setDuplicateWarning(null);
      return;
    }

    const found = mediaList.find(
      (m) =>
        m.title.toLowerCase().trim() === val.toLowerCase().trim() &&
        m.type === formData.type
    );

    if (found) {
      setDuplicateWarning(
        `⚠️ Iyi "${found.title}" (${found.type.toUpperCase()}) isanzweho! Niba ukomeje, izongerwaho parts cyangwa episodes nshya kuri yo aho kuyiteraho kabiri.`
      );
    } else {
      setDuplicateWarning(null);
    }
  };

  const handleAddCategory = () => {
    if (!newCat.trim()) return;
    const formatted = newCat.trim();
    if (!categories.includes(formatted)) {
      setCategories((prev) => [formatted, ...prev]);
      setFormData((prev) => ({ ...prev, folderCategory: formatted }));
      setNotification(`✅ Folder "${formatted}" yaremwe neza!`);
    }
    setNewCat("");
    setTimeout(() => setNotification(null), 3000);
  };

  const handleAddTranslator = () => {
    if (!newTranslator.trim()) return;
    const formatted = newTranslator.trim();
    if (!translators.includes(formatted)) {
      setTranslators((prev) => [formatted, ...prev]);
      setFormData((prev) => ({ ...prev, translator: formatted }));
      setNotification(`✅ Umusobanuzi "${formatted}" yongewemo neza!`);
    }
    setNewTranslator("");
    setTimeout(() => setNotification(null), 3000);
  };

  const handleBatchFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newStaged: StagedFile[] = [];
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];

    Array.from(files).forEach((file, index) => {
      let defaultName = "";
      if (formData.type === "movie") {
        const letter =
          letters[stagedFiles.length + index] ||
          `Part ${stagedFiles.length + index + 1}`;
        defaultName = `Part ${letter}`;
      } else {
        const nextEpNum = stagedFiles.length + index + 1;
        defaultName = `EP ${nextEpNum}`;
      }

      newStaged.push({
        name: defaultName,
        file,
        status: "pending",
        progressText: `0 MB / ${(file.size / (1024 * 1024)).toFixed(1)} MB (0%)`,
        progressPercent: 0,
      });
    });

    setStagedFiles((prev) => [...prev, ...newStaged]);
    e.target.value = "";
  };

  const handleUpdateFileName = (index: number, newName: string) => {
    setStagedFiles((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, name: newName } : item))
    );
  };

  const handleRemoveStagedFile = (index: number) => {
    setStagedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const waitUntilPreviousIsComplete = async (index: number, prevName: string) => {
    if (index <= 0) return;
    while (!completedSetRef.current.has(index - 1)) {
      setStagedFiles((prev) =>
        prev.map((f, idx) =>
          idx === index
            ? {
                ...f,
                status: "waiting_prev",
                progressPercent: 100,
                progressText: `⏳ Yageze ku ntego — itegereje ${prevName} ko irangira complete...`,
              }
            : f
        )
      );
      await new Promise((r) => setTimeout(r, 400));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.title || stagedFiles.length === 0) {
      alert("Nyamuneka uzuze izina rya filime cyangwa series kandi uhitemo amavidiyo!");
      return;
    }

    const normalizedTitle = formData.title.toLowerCase().trim();
    const existingMedia = mediaList.find(
      (m) =>
        m.title.toLowerCase().trim() === normalizedTitle &&
        m.type === formData.type
    );

    if (existingMedia) {
      const confirmAdd = window.confirm(
        `⚠️ Iyi "${existingMedia.title}" (${existingMedia.type.toUpperCase()}) isanzwe irimo!\n\nUrifuza kongeraho izi video nshya kuri yo aho kuyiteraho kabiri?`
      );
      if (!confirmAdd) return;
    }

    setUploading(true);
    completedSetRef.current = new Set();
    setOverallProgress(
      `Kohereza ebyiri ebyiri muri ${targetR2FolderPath} (iy'inyuma itegereza iy'imbere)...`
    );

    let createdRecordId: string | null = existingMedia ? existingMedia.id : null;
    const publishedParts: { name: string; url: string }[] = existingMedia
      ? [...existingMedia.episodes_data]
      : [];

    // Buri video ibika { name, url } yayo ku murongo wayo kugira ngo zandikwe mu buryo bukurikiranye
    const orderedResults: ({ name: string; url: string } | null)[] = stagedFiles.map(
      () => null
    );
    let nextDbCommitIndex = 0;

    const flushCompletedToSupabase = async () => {
      while (
        nextDbCommitIndex < stagedFiles.length &&
        orderedResults[nextDbCommitIndex] !== null
      ) {
        const entry = orderedResults[nextDbCommitIndex]!;
        publishedParts.push(entry);

        const payload = {
          title: formData.title.trim(),
          type: formData.type,
          folder_category: formData.folderCategory,
          translator: formData.translator,
          rating: formData.rating,
          year: formData.year,
          download_url: entry.url,
          episodes_data: [...publishedParts],
          poster_url: formData.posterUrl.trim(),
          trailer_url: formData.trailerUrl.trim(),
          synopsis: formData.synopsis.trim(),
          is_latest: true,
          downloads_count: 0,
        };

        if (!createdRecordId) {
          const { data: insertedData, error: insertError } = await supabaseNew
            .from("media")
            .insert([payload])
            .select("id")
            .single();

          if (insertError) throw insertError;
          createdRecordId = insertedData.id;
        } else {
          const { error: updateError } = await supabaseNew
            .from("media")
            .update({
              episodes_data: [...publishedParts],
              download_url: entry.url,
              is_latest: true,
            })
            .eq("id", createdRecordId);

          if (updateError) throw updateError;
        }

        nextDbCommitIndex++;
      }
    };

    try {
      const CONCURRENCY_LIMIT = 2;
      let currentIndex = 0;

      const uploadSingleFileWithControls = async (i: number): Promise<void> => {
        const item = stagedFiles[i];

        setStagedFiles((prev) =>
          prev.map((f, idx) =>
            idx === i
              ? { ...f, status: "uploading", progressText: "Gutegura link ya R2..." }
              : f
          )
        );

        const presRes = await fetch("/api/admin/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            fileName: item.file.name,
            fileType: item.file.type || "video/mp4",
            folderPath: targetR2FolderPath,
            mediaType: formData.type,
            year: formData.year,
            folderName: formData.folderCategory,
            translator: formData.translator,
            subFolder: formData.subFolder,
          }),
        });

        if (!presRes.ok) {
          throw new Error(`Gushaka Presigned URL byanze kuri ${item.name}.`);
        }
        const presData = await presRes.json();
        const uploadUrl = presData.uploadUrl || presData.presignedUrl;
        const publicUrl = presData.publicUrl || presData.fileUrl;

        if (!uploadUrl || !publicUrl) {
          throw new Error(`Nta uploadUrl / publicUrl yabonetse kuri ${item.name}.`);
        }

        let uploadedBytes = 0;

        while (uploadedBytes < item.file.size) {
          while (!navigator.onLine || pausedIndicesRef.current.includes(i)) {
            setStagedFiles((prev) =>
              prev.map((f, idx) =>
                idx === i
                  ? {
                      ...f,
                      progressText: !navigator.onLine
                        ? "⏸️ Interineti yabuze (Waiting for network...)"
                        : "⏸️ Iri kuri Pause (Kanda Resume kugira ngo ikomeze)",
                    }
                  : f
              )
            );
            await new Promise((r) => setTimeout(r, 1000));
          }

          const chunk = item.file.slice(uploadedBytes);

          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhrRefs.current[i] = xhr;

            xhr.open("PUT", uploadUrl);
            xhr.setRequestHeader("Content-Type", item.file.type || "video/mp4");
            xhr.setRequestHeader(
              "Content-Range",
              `bytes ${uploadedBytes}-${item.file.size - 1}/${item.file.size}`
            );
            xhr.timeout = 86400000;

            xhr.upload.onprogress = (event) => {
              if (event.lengthComputable) {
                const currentLoaded = uploadedBytes + event.loaded;
                const percent = Math.round((currentLoaded / item.file.size) * 100);
                const loadedMb = (currentLoaded / (1024 * 1024)).toFixed(1);
                const totalMb = (item.file.size / (1024 * 1024)).toFixed(1);

                setStagedFiles((prev) =>
                  prev.map((f, idx) =>
                    idx === i
                      ? {
                          ...f,
                          progressPercent: percent,
                          progressText: `${loadedMb} MB / ${totalMb} MB (${percent}%)`,
                        }
                      : f
                  )
                );
              }
            };

            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                uploadedBytes = item.file.size;
                resolve();
              } else {
                reject(new Error(`R2 Upload Error: Status ${xhr.status}`));
              }
            };

            xhr.onerror = () => reject(new Error("NetworkError"));
            xhr.ontimeout = () => reject(new Error("Timeout"));
            xhr.send(chunk);
          }).catch(async (err: Error) => {
            if (err.message === "NetworkError" || !navigator.onLine) {
              while (!navigator.onLine) {
                await new Promise((r) => setTimeout(r, 2000));
              }
            } else if (!pausedIndicesRef.current.includes(i)) {
              throw err;
            }
          });
        }

        // Niba iy'inyuma yarangije upload mbere y'iy'imbere, itegereza ko iy'imbere iba complete
        const prevItem = i > 0 ? stagedFiles[i - 1] : null;
        if (prevItem) {
          await waitUntilPreviousIsComplete(i, prevItem.name);
        }

        orderedResults[i] = { name: item.name, url: publicUrl };
        await flushCompletedToSupabase();

        completedSetRef.current.add(i);

        setStagedFiles((prev) =>
          prev.map((f, idx) =>
            idx === i
              ? {
                  ...f,
                  status: "completed",
                  progressPercent: 100,
                  progressText: "Complete • Live kuri Website ✅",
                }
              : f
          )
        );
      };

      const workers = Array(Math.min(CONCURRENCY_LIMIT, stagedFiles.length))
        .fill(null)
        .map(async () => {
          while (currentIndex < stagedFiles.length) {
            const currentIdx = currentIndex++;
            setOverallProgress(
              `Kohereza ebyiri ebyiri muri ${targetR2FolderPath} (ku murongo)...`
            );
            await uploadSingleFileWithControls(currentIdx);
          }
        });

      await Promise.all(workers);

      setNotification(
        `🎉 "${formData.title}" yoherejwe neza ku murongo muri ${targetR2FolderPath}!`
      );
      setFormData((prev) => ({
        ...prev,
        title: "",
        posterUrl: "",
        trailerUrl: "",
        synopsis: "",
      }));
      setStagedFiles([]);
      setUploading(false);
      setOverallProgress("");
      setDuplicateWarning(null);
      fetchMediaList();

      setTimeout(() => setNotification(null), 5000);
    } catch (err: any) {
      console.error(err);
      alert("❌ Habaye ikibazo: " + (err.message || "Unknown error"));
      setUploading(false);
      setOverallProgress("");
      fetchMediaList();
    }
  };

  return (
    <AdminShell active="dashboard">
      <div className="space-y-7 text-slate-900">
        <div className="bg-white border border-slate-200/90 p-6 rounded-2xl flex flex-col sm:flex-row justify-between items-center gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center text-white font-black text-xl shadow-md shadow-indigo-200">
              R
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900">
                RebaNova Upload & Control Center
              </h1>
              <p className="text-xs text-slate-500 font-semibold">
                2x Ordered Upload (Wait for Prev Complete) • R2 Nested Folders 🚀
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => navigate("/admin/movies")}
              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
            >
              🎥 Movies Manager ↗
            </button>
            <button
              onClick={() => navigate("/admin/series")}
              className="bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
            >
              📺 Series Manager ↗
            </button>
            <button
              onClick={handleLogout}
              className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
            >
              Logout ⎋
            </button>
          </div>
        </div>

        {notification && (
          <div
            role="status"
            className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-4 rounded-2xl text-center font-bold shadow-sm"
          >
            {notification}
          </div>
        )}

        <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-sm">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
              Total Library
            </p>
            <p className="mt-2 text-2xl font-black text-slate-900">
              {mediaList.length}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-sm">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
              Movies
            </p>
            <p className="mt-2 text-2xl font-black text-indigo-600">
              {mediaList.filter((i) => i.type === "movie").length}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-sm">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
              Series
            </p>
            <p className="mt-2 text-2xl font-black text-violet-600">
              {mediaList.filter((i) => i.type === "series").length}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-sm">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
              Downloads
            </p>
            <p className="mt-2 text-2xl font-black text-emerald-600">
              {mediaList
                .reduce((sum, item) => sum + (Number(item.downloads_count) || 0), 0)
                .toLocaleString()}
            </p>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200/80 p-6 sm:p-8 rounded-2xl space-y-6 shadow-sm">
            <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <span>🚀</span> Shyiramo Filime cyangwa Series Nshya (R2 Folders)
              </h2>
              <span className="text-[11px] font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full truncate max-w-xs">
                {targetR2FolderPath}/
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    setFormData({ ...formData, type: "movie" });
                    setStagedFiles([]);
                  }}
                  className={`p-3.5 rounded-2xl font-black text-xs border cursor-pointer transition ${
                    formData.type === "movie"
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-md"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  🎥 Movie (Parts)
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    setFormData({ ...formData, type: "series" });
                    setStagedFiles([]);
                  }}
                  className={`p-3.5 rounded-2xl font-black text-xs border cursor-pointer transition ${
                    formData.type === "series"
                      ? "bg-violet-600 text-white border-violet-600 shadow-md"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  📺 Series (Episodes)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Izina rya Filime cyangwa Series
                  </label>
                  <input
                    type="text"
                    required
                    disabled={uploading}
                    placeholder="Urugero: Friends cyangwa Blossom in Darkness"
                    value={formData.title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  />
                  {duplicateWarning && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3 rounded-xl font-bold mt-2">
                      {duplicateWarning}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Umwaka (Folder)
                  </label>
                  <input
                    type="text"
                    disabled={uploading}
                    value={formData.year}
                    onChange={(e) =>
                      setFormData({ ...formData, year: e.target.value })
                    }
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    📁 Folder / Category
                  </label>
                  <select
                    value={formData.folderCategory}
                    disabled={uploading}
                    onChange={(e) =>
                      setFormData({ ...formData, folderCategory: e.target.value })
                    }
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    🎙️ Umusobanuzi (Folder)
                  </label>
                  <select
                    value={formData.translator}
                    disabled={uploading}
                    onChange={(e) =>
                      setFormData({ ...formData, translator: e.target.value })
                    }
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  >
                    {translators.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    📂 Sub-folder (R2)
                  </label>
                  <input
                    type="text"
                    disabled={uploading}
                    placeholder="movie"
                    value={formData.subFolder}
                    onChange={(e) =>
                      setFormData({ ...formData, subFolder: e.target.value })
                    }
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="bg-slate-50 border-2 border-dashed border-slate-300 hover:border-indigo-500 p-6 rounded-2xl space-y-4 transition text-center relative group">
                <input
                  type="file"
                  accept="video/*"
                  multiple
                  disabled={uploading}
                  onChange={handleBatchFilesSelected}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                />

                <div className="flex flex-col items-center justify-center space-y-2 py-3">
                  <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center text-xl shadow-inner group-hover:scale-105 transition">
                    📂
                  </div>
                  <div className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs px-5 py-2.5 rounded-xl shadow transition cursor-pointer">
                    <span>Hitamo Amavidiyo (Select Files)</span>
                  </div>
                  <p className="text-xs text-slate-500 font-bold">
                    Bizajya muri:{" "}
                    <span className="font-mono text-indigo-700">
                      {targetR2FolderPath}/
                    </span>
                  </p>
                </div>

                {stagedFiles.length > 0 && (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1 text-left pt-2 border-t border-slate-200 z-20 relative">
                    <div className="flex justify-between items-center text-xs font-bold text-slate-700 px-1">
                      <span>Amavidiyo yatoranyijwe ({stagedFiles.length}):</span>
                    </div>

                    {stagedFiles.map((item, index) => (
                      <div
                        key={index}
                        className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5 shadow-sm"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={item.name}
                            disabled={uploading}
                            onChange={(e) =>
                              handleUpdateFileName(index, e.target.value)
                            }
                            className="w-24 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800"
                          />
                          <span className="text-xs text-slate-600 truncate flex-1 font-medium">
                            {item.file.name}
                          </span>
                          {!uploading && (
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleRemoveStagedFile(index);
                              }}
                              className="text-rose-500 font-bold text-xs px-2 py-1 cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>

                        <div className="flex justify-between items-center text-[11px] font-bold">
                          <span
                            className={
                              item.status === "completed"
                                ? "text-emerald-600"
                                : item.status === "waiting_prev"
                                ? "text-amber-600"
                                : "text-indigo-600"
                            }
                          >
                            {item.progressText}
                          </span>
                          <span className="uppercase text-[9px] px-2 py-0.5 rounded border bg-slate-100 text-slate-600">
                            {item.status}
                          </span>
                        </div>

                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden border">
                          <div
                            className={`h-full transition-all ${
                              item.status === "completed"
                                ? "bg-emerald-500"
                                : item.status === "waiting_prev"
                                ? "bg-amber-500"
                                : "bg-indigo-600"
                            }`}
                            style={{ width: `${item.progressPercent}%` }}
                          ></div>
                        </div>

                        {item.status === "uploading" && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (pausedIndices.includes(index)) {
                                  setPausedIndices(
                                    pausedIndices.filter((i) => i !== index)
                                  );
                                } else {
                                  setPausedIndices([...pausedIndices, index]);
                                  if (xhrRefs.current[index])
                                    xhrRefs.current[index].abort();
                                }
                              }}
                              className="bg-amber-100 hover:bg-amber-200 text-amber-800 text-[10px] font-extrabold px-3 py-1 rounded-lg cursor-pointer"
                            >
                              {pausedIndices.includes(index)
                                ? "▶️ Resume"
                                : "⏸️ Pause"}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    🖼️ Poster Image URL
                  </label>
                  <div className="flex items-center gap-2.5">
                    <img
                      src={formData.posterUrl.trim() || FALLBACK_POSTER}
                      alt="Poster preview"
                      onError={(e) => {
                        if (
                          e.currentTarget.src !==
                          window.location.origin + FALLBACK_POSTER
                        ) {
                          e.currentTarget.src = FALLBACK_POSTER;
                        }
                      }}
                      className="w-10 h-12 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0"
                    />
                    <input
                      type="url"
                      disabled={uploading}
                      placeholder="https://..."
                      value={formData.posterUrl}
                      onChange={(e) =>
                        setFormData({ ...formData, posterUrl: e.target.value })
                      }
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    🎥 YouTube Trailer URL
                  </label>
                  <input
                    type="url"
                    disabled={uploading}
                    placeholder="https://youtube.com/watch?v=..."
                    value={formData.trailerUrl}
                    onChange={(e) =>
                      setFormData({ ...formData, trailerUrl: e.target.value })
                    }
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 font-semibold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {uploading && (
                <div className="bg-indigo-50 border border-indigo-200 p-4 rounded-2xl text-center space-y-1">
                  <p className="text-xs font-black text-indigo-700 animate-pulse">
                    {overallProgress}
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={uploading || stagedFiles.length === 0}
                className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-black text-sm py-4 rounded-2xl shadow-lg shadow-indigo-200 transition cursor-pointer disabled:opacity-50"
              >
                {uploading
                  ? "Biri koherezwa..."
                  : `💾 OHEREZA ${stagedFiles.length} VIDEOS MURI R2 FOLDER`}
              </button>
            </form>
          </div>

          <div className="space-y-6">
            <div className="bg-white border border-slate-200/80 p-6 rounded-2xl space-y-4 shadow-sm">
              <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                <span>📁</span> Kora Folder / Category Nshya
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Izina rya folder (urugero: america)..."
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-indigo-600"
                />
                <button
                  type="button"
                  onClick={handleAddCategory}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs px-4 py-2 rounded-xl cursor-pointer shrink-0"
                >
                  + Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {categories.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() =>
                      setFormData((prev) => ({ ...prev, folderCategory: c }))
                    }
                    className={`text-[11px] font-bold border px-3 py-1.5 rounded-xl cursor-pointer transition ${
                      formData.folderCategory === c
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 p-6 rounded-2xl space-y-4 shadow-sm">
              <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                <span>🎙️</span> Ongeraho Umusobanuzi
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Izina ry'umusobanuzi..."
                  value={newTranslator}
                  onChange={(e) => setNewTranslator(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-indigo-600"
                />
                <button
                  type="button"
                  onClick={handleAddTranslator}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs px-4 py-2 rounded-xl cursor-pointer shrink-0"
                >
                  + Add
                </button>
              </div>
              <div className="flex flex-col gap-2 pt-1 max-h-48 overflow-y-auto">
                {translators.map((t) => (
                  <button
                    type="button"
                    key={t}
                    onClick={() =>
                      setFormData((prev) => ({ ...prev, translator: t }))
                    }
                    className={`text-left text-[11px] font-semibold border px-3 py-2 rounded-xl cursor-pointer transition ${
                      formData.translator === t
                        ? "bg-violet-600 text-white border-violet-600 font-bold"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
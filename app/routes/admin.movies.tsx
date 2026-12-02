import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { AdminShell } from "~/components/AdminShell";
import { createClient } from "@supabase/supabase-js";

// 1. PROJECT YA KERA (Gusoma gusa)
const SUPABASE_OLD_URL = "https://erlodtwgrvzugzjdakfq.supabase.co";
const SUPABASE_OLD_KEY = "sb_publishable_GBQqAF7dV4FukTFqKzkXdA_x3QX93sy";
export const supabaseOld = createClient(SUPABASE_OLD_URL, SUPABASE_OLD_KEY);

// 2. PROJECT NSHYA (Gusoma, Guhindura, no Gusiba)
const SUPABASE_NEW_URL = "https://iesscgeoxjvmzzopxwco.supabase.co";
const SUPABASE_NEW_KEY = "sb_publishable_tPaxXV8bMtVuliwbCU3RHg_WO3amkh2";
export const supabaseNew = createClient(SUPABASE_NEW_URL, SUPABASE_NEW_KEY);

const FALLBACK_POSTER = "/og-banner.png";

interface PartItem {
  name: string;
  url: string;
}

interface StagedFile {
  name: string;
  file: File;
  status: "pending" | "uploading" | "waiting_prev" | "completed" | "error";
  progressText: string;
  progressPercent: number;
}

interface MovieItem {
  id: string;
  title: string;
  folder_category: string;
  translator: string;
  poster_url?: string;
  trailer_url?: string;
  synopsis?: string;
  year?: string;
  rating?: string;
  episodes_data: PartItem[];
  downloads_count: number;
  created_at: string;
}

interface TwoWeekFolder {
  id: string;
  label: string;
  dateRange: string;
  movies: MovieItem[];
  totalDownloads: number;
}

function slugifySegment(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function composeR2FolderPath(params: {
  year: string;
  folderName: string;
  translator: string;
  subFolder: string;
}): string {
  const segments = [
    "files",
    "movie",
    slugifySegment(params.year) || String(new Date().getFullYear()),
    slugifySegment(params.folderName) || "general",
    slugifySegment(params.translator),
    slugifySegment(params.subFolder),
  ].filter(Boolean);
  return segments.join("/");
}

async function deleteUrlsFromR2(urls: string[]): Promise<void> {
  const validUrls = urls.filter((u) => typeof u === "string" && u.trim().length > 0);
  if (validUrls.length === 0) return;

  const res = await fetch("/api/admin/upload", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ urls: validUrls }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || "Byanze gusiba kuri Cloudflare R2");
  }
}

export default function AdminMoviesManager() {
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    fetch("/api/admin/session", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((session) => {
        if (!active) return;
        if (!session?.authenticated) navigate("/admin");
        else fetchMoviesList();
      })
      .catch(() => {
        if (active) navigate("/admin");
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const [moviesList, setMoviesList] = useState<MovieItem[]>([]);
  const [openedFolderId, setOpenedFolderId] = useState<string | null>(null);
  const [selectedMovie, setSelectedMovie] = useState<MovieItem | null>(null);
  const [modalMode, setModalMode] = useState<"view" | "edit" | null>(null);

  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editTranslator, setEditTranslator] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editPoster, setEditPoster] = useState("");
  const [editTrailer, setEditTrailer] = useState("");
  const [editSynopsis, setEditSynopsis] = useState("");
  const [editSubFolder, setEditSubFolder] = useState("movie");
  const [editableParts, setEditableParts] = useState<PartItem[]>([]);
  const [removedPartUrls, setRemovedPartUrls] = useState<string[]>([]);
  const [savingMeta, setSavingMeta] = useState(false);

  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [notification, setNotification] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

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
        year: editYear,
        folderName: editCategory,
        translator: editTranslator,
        subFolder: editSubFolder,
      }),
    [editYear, editCategory, editTranslator, editSubFolder]
  );

  const fetchMoviesList = async () => {
    const [oldRes, newRes] = await Promise.all([
      supabaseOld
        .from("media")
        .select("*")
        .eq("type", "movie")
        .order("created_at", { ascending: false }),
      supabaseNew
        .from("media")
        .select("*")
        .eq("type", "movie")
        .order("created_at", { ascending: false }),
    ]);

    const combined = [...(newRes.data || []), ...(oldRes.data || [])];
    const unique = Array.from(
      new Map(combined.map((item) => [item.id, item])).values()
    ) as MovieItem[];
    setMoviesList(unique);

    if (selectedMovie) {
      const updatedCurrent = unique.find((m) => String(m.id) === String(selectedMovie.id));
      if (updatedCurrent) {
        setSelectedMovie(updatedCurrent);
        setEditableParts(updatedCurrent.episodes_data || []);
      }
    }
  };

  const twoWeekFolders: TwoWeekFolder[] = useMemo(() => {
    const now = Date.now();
    const twoWeeksMs = 14 * 24 * 60 * 60 * 1000;
    const folderMap = new Map<number, MovieItem[]>();

    moviesList.forEach((movie) => {
      const createdTime = new Date(movie.created_at).getTime();
      const diff = Math.max(0, now - createdTime);
      const bucketIndex = Math.floor(diff / twoWeeksMs);

      if (!folderMap.has(bucketIndex)) {
        folderMap.set(bucketIndex, []);
      }
      folderMap.get(bucketIndex)!.push(movie);
    });

    const sortedBuckets = Array.from(folderMap.keys()).sort((a, b) => a - b);

    return sortedBuckets.map((bucketIndex) => {
      const movies = folderMap.get(bucketIndex)!;
      const startDate = new Date(now - (bucketIndex + 1) * twoWeeksMs);
      const endDate = new Date(now - bucketIndex * twoWeeksMs);

      const fmt = (d: Date) =>
        d.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });

      let label = "";
      if (bucketIndex === 0) label = "Ibyumweru 2 Bishize (0 - 2 Weeks)";
      else if (bucketIndex === 1) label = "Ibyumweru 2 - 4 Bishize";
      else label = `Ibyumweru ${bucketIndex * 2} - ${(bucketIndex + 1) * 2} Bishize`;

      const totalDownloads = movies.reduce(
        (sum, m) => sum + (Number(m.downloads_count) || 0),
        0
      );

      return {
        id: `bucket-${bucketIndex}`,
        label,
        dateRange: `${fmt(startDate)} — ${fmt(endDate)}`,
        movies,
        totalDownloads,
      };
    });
  }, [moviesList]);

  const currentFolder = twoWeekFolders.find((f) => f.id === openedFolderId) || null;

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return moviesList.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.folder_category || "").toLowerCase().includes(q) ||
        (m.translator || "").toLowerCase().includes(q)
    );
  }, [searchQuery, moviesList]);

  const openEditModal = (movie: MovieItem) => {
    setSelectedMovie(movie);
    setEditTitle(movie.title);
    setEditCategory(movie.folder_category || "Action");
    setEditTranslator(movie.translator || "Rocky");
    setEditYear(movie.year || new Date().getFullYear().toString());
    setEditPoster(movie.poster_url || "");
    setEditTrailer(movie.trailer_url || "");
    setEditSynopsis(movie.synopsis || "");
    setEditSubFolder("movie");
    setEditableParts(movie.episodes_data ? [...movie.episodes_data] : []);
    setRemovedPartUrls([]);
    setStagedFiles([]);
    setPausedIndices([]);
    setModalMode("edit");
  };

  const closeModal = () => {
    if (uploading || savingMeta) return;
    setModalMode(null);
    setSelectedMovie(null);
    setStagedFiles([]);
    setRemovedPartUrls([]);
    setPausedIndices([]);
  };

  const handleSaveMovieMeta = async () => {
    if (!selectedMovie) return;
    if (!editTitle.trim()) {
      alert("Izina rya filime ntirigomba kuba ubusa!");
      return;
    }

    setSavingMeta(true);
    try {
      if (removedPartUrls.length > 0) {
        await deleteUrlsFromR2(removedPartUrls);
      }

      const updatePayload = {
        title: editTitle.trim(),
        folder_category: editCategory.trim(),
        translator: editTranslator.trim(),
        year: editYear.trim(),
        poster_url: editPoster.trim(),
        trailer_url: editTrailer.trim(),
        synopsis: editSynopsis.trim(),
        episodes_data: editableParts,
        download_url: editableParts[0]?.url || "",
      };

      // GUSARA / KUHANDLERIKE: Bikorwa kuri New Supabase gusa
      const { error } = await supabaseNew
        .from("media")
        .update(updatePayload)
        .eq("id", selectedMovie.id);

      if (error) {
        throw new Error(error.message);
      }

      setRemovedPartUrls([]);
      setNotification(`✅ Filime "${editTitle}" yavuguruwe neza muri New Supabase!`);
      await fetchMoviesList();
      closeModal();
      setTimeout(() => setNotification(null), 3500);
    } catch (err: any) {
      alert("❌ Habaye ikibazo mu kuvugurura: " + (err?.message || "Unknown error"));
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDeleteMovie = async (movie: MovieItem) => {
    if (!confirm(`Wifuza koko gusiba filime "${movie.title}" no kuri R2 burundu?`)) return;

    try {
      const urlsToDelete = Array.isArray(movie.episodes_data)
        ? movie.episodes_data.map((p) => p.url).filter(Boolean)
        : [];
      await deleteUrlsFromR2(urlsToDelete);

      const { error } = await supabaseNew.from("media").delete().eq("id", movie.id);
      if (error) {
        throw new Error(error.message);
      }

      setNotification(`🗑️ Filime "${movie.title}" yasibwe kuri R2 no muri database!`);
      if (selectedMovie?.id === movie.id) closeModal();
      await fetchMoviesList();
      setTimeout(() => setNotification(null), 3500);
    } catch (err: any) {
      alert("❌ Habaye ikibazo mu gusiba: " + (err?.message || "Unknown error"));
    }
  };

  const handlePartNameChange = (index: number, newName: string) => {
    setEditableParts((prev) =>
      prev.map((part, idx) => (idx === index ? { ...part, name: newName } : part))
    );
  };

  const handleRemovePart = (index: number) => {
    if (!confirm("Wifuza gusiba iki gice (part)?")) return;
    const target = editableParts[index];
    if (target?.url) {
      setRemovedPartUrls((prev) => Array.from(new Set([...prev, target.url])));
    }
    setEditableParts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleBatchFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !selectedMovie) return;

    const newStaged: StagedFile[] = [];
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];
    const currentCount = editableParts.length + stagedFiles.length;

    Array.from(files).forEach((file, index) => {
      const letterIndex = currentCount + index;
      const partLetter = letters[letterIndex] || `Part ${letterIndex + 1}`;
      newStaged.push({
        name: `Part ${partLetter}`,
        file,
        status: "pending",
        progressText: `0 MB / ${(file.size / (1024 * 1024)).toFixed(1)} MB (0%)`,
        progressPercent: 0,
      });
    });

    setStagedFiles((prev) => [...prev, ...newStaged]);
    e.target.value = "";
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

  const handleAppendMovieParts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMovie || stagedFiles.length === 0) return;

    setUploading(true);
    completedSetRef.current = new Set();
    setProgressText(
      `Kohereza ebyiri ebyiri muri ${targetR2FolderPath} (iy'inyuma itegereza iy'imbere)...`
    );

    const updatedPartsList = [...editableParts];
    const orderedResults: (PartItem | null)[] = stagedFiles.map(() => null);
    let nextDbCommitIndex = 0;

    const flushCompletedToSupabase = async () => {
      while (
        nextDbCommitIndex < stagedFiles.length &&
        orderedResults[nextDbCommitIndex] !== null
      ) {
        const entry = orderedResults[nextDbCommitIndex]!;
        updatedPartsList.push(entry);

        const { error } = await supabaseNew
          .from("media")
          .update({
            episodes_data: [...updatedPartsList],
            download_url: updatedPartsList[0]?.url || entry.url,
            is_latest: true,
          })
          .eq("id", selectedMovie.id);

        if (error) throw error;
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
            mediaType: "movie",
            year: editYear,
            folderName: editCategory,
            translator: editTranslator,
            subFolder: editSubFolder,
          }),
        });

        if (!presRes.ok) throw new Error(`Gushaka Presigned URL byanze kuri ${item.name}.`);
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
            setProgressText(`Kohereza muri ${targetR2FolderPath}...`);
            await uploadSingleFileWithControls(currentIdx);
          }
        });

      await Promise.all(workers);

      setNotification(
        `🎉 Parts nshya zongerewe kuri "${selectedMovie.title}" muri ${targetR2FolderPath}!`
      );
      setEditableParts(updatedPartsList);
      setStagedFiles([]);
      setUploading(false);
      setProgressText("");
      await fetchMoviesList();
      setTimeout(() => setNotification(null), 4000);
    } catch (err: any) {
      alert("❌ Habaye ikibazo: " + (err?.message || "Unknown error"));
      setUploading(false);
      setProgressText("");
    }
  };

  const totalAllDownloads = moviesList.reduce(
    (sum, m) => sum + (Number(m.downloads_count) || 0),
    0
  );

  const activeList = searchQuery.trim() ? searchResults : currentFolder?.movies || [];

  return (
    <AdminShell active="movies">
      <div className="space-y-6 text-slate-900">
        <div className="bg-white border border-slate-200/90 p-5 sm:p-6 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 bg-indigo-600 rounded-xl flex items-center justify-center text-white font-black text-xl shadow-md">
              📁
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900">
                Movies File Manager (2-Week Folders)
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Amafilime yose yo muri Old & New DB • Total Downloads:{" "}
                <span className="text-emerald-600 font-extrabold">
                  {totalAllDownloads.toLocaleString()}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <input
              type="text"
              placeholder="🔍 Shakisha filime..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="flex-1 md:w-60 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={() => navigate("/admin/dashboard")}
              className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer"
            >
              + Upload Movie
            </button>
          </div>
        </div>

        {notification && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm p-3.5 rounded-xl text-center font-bold">
            {notification}
          </div>
        )}

        <div className="flex items-center justify-between bg-white border border-slate-200/80 px-4 py-3 rounded-xl text-xs font-bold shadow-sm">
          <div className="flex items-center gap-2 text-slate-600">
            <button
              type="button"
              onClick={() => {
                setOpenedFolderId(null);
                setSearchQuery("");
              }}
              className={`hover:text-indigo-600 cursor-pointer flex items-center gap-1.5 ${
                !openedFolderId && !searchQuery.trim() ? "text-indigo-600 font-black" : ""
              }`}
            >
              <span>🏠</span>
              <span>All Folders (Ibyumweru)</span>
            </button>

            {currentFolder && !searchQuery.trim() && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-slate-900 font-black">{currentFolder.label}</span>
              </>
            )}

            {searchQuery.trim() && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-indigo-600 font-black">Search: "{searchQuery}"</span>
              </>
            )}
          </div>
        </div>

        {!openedFolderId && !searchQuery.trim() && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200/80 flex justify-between items-center text-[11px] font-extrabold uppercase text-slate-500">
              <span>Izina rya Folder (Ibyumweru Bibiri)</span>
              <span>Amafilime & Downloads Nyakuri</span>
            </div>

            <div className="divide-y divide-slate-100">
              {twoWeekFolders.map((folder) => (
                <div
                  key={folder.id}
                  onClick={() => setOpenedFolderId(folder.id)}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 hover:bg-indigo-50/50 transition cursor-pointer group"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center text-xl">
                      📁
                    </div>
                    <div>
                      <p className="font-black text-sm text-slate-900 group-hover:text-indigo-700">
                        {folder.label}
                      </p>
                      <p className="text-[11px] text-slate-500 font-medium">{folder.dateRange}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 sm:gap-5">
                    <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-lg">
                      {folder.movies.length} Movies
                    </span>
                    <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-3 py-1 rounded-lg">
                      📥 {folder.totalDownloads.toLocaleString()} Downloads
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(openedFolderId || searchQuery.trim()) && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200/80 flex justify-between items-center">
              <h2 className="text-sm font-black text-slate-900">
                {searchQuery.trim()
                  ? `Ibisubizo bya "${searchQuery}" (${activeList.length})`
                  : `${currentFolder?.label} — (${activeList.length} Movies)`}
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50/70 text-slate-500 uppercase font-extrabold text-[10px] border-b">
                  <tr>
                    <th className="py-3 px-5">Izina rya Filime</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Umusobanuzi</th>
                    <th className="py-3 px-4 text-center">Parts</th>
                    <th className="py-3 px-4 text-center">Downloads</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeList.map((movie) => (
                    <tr key={movie.id} className="hover:bg-slate-50/90 transition">
                      <td className="py-3.5 px-5 font-bold text-slate-900">{movie.title}</td>
                      <td className="py-3.5 px-4">{movie.folder_category}</td>
                      <td className="py-3.5 px-4">{movie.translator}</td>
                      <td className="py-3.5 px-4 text-center font-bold text-indigo-600">
                        {movie.episodes_data?.length || 1}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="bg-emerald-50 text-emerald-700 px-2.5 py-0.5 rounded font-black">
                          📥 {(movie.downloads_count || 0).toLocaleString()}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right space-x-1.5">
                        <button
                          onClick={() => openEditModal(movie)}
                          className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold px-2.5 py-1.5 rounded cursor-pointer text-[11px]"
                        >
                          ✏️ Edit / +Part
                        </button>
                        <button
                          onClick={() => handleDeleteMovie(movie)}
                          className="bg-rose-50 text-rose-600 font-bold px-2.5 py-1.5 rounded cursor-pointer text-[11px]"
                        >
                          🗑️
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {modalMode === "edit" && selectedMovie && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl my-8 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b pb-4">
              <h3 className="text-lg font-black">
                Hindura cyangwa Ongeramo Parts: {selectedMovie.title}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="font-bold text-slate-500 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold">Izina rya Filime</label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold">Umwaka</label>
                  <input
                    type="text"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold">Folder / Category</label>
                  <input
                    type="text"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold">Umusobanuzi</label>
                  <input
                    type="text"
                    value={editTranslator}
                    onChange={(e) => setEditTranslator(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold">Sub-folder (R2)</label>
                  <input
                    type="text"
                    value={editSubFolder}
                    onChange={(e) => setEditSubFolder(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold">Poster Image URL</label>
                <div className="mt-1 flex items-center gap-3">
                  <img
                    src={editPoster.trim() || FALLBACK_POSTER}
                    alt="Poster preview"
                    onError={(e) => {
                      if (
                        e.currentTarget.src !==
                        window.location.origin + FALLBACK_POSTER
                      ) {
                        e.currentTarget.src = FALLBACK_POSTER;
                      }
                    }}
                    className="w-10 h-12 rounded-lg object-cover bg-slate-100 border shrink-0"
                  />
                  <input
                    type="url"
                    value={editPoster}
                    onChange={(e) => setEditPoster(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <label className="text-xs font-extrabold uppercase">
                  Parts zihari zishobora guhindurwa:
                </label>
                {editableParts.map((part, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border"
                  >
                    <input
                      type="text"
                      value={part.name}
                      onChange={(e) => handlePartNameChange(idx, e.target.value)}
                      className="w-28 bg-white border rounded px-2 py-1 text-xs font-bold"
                    />
                    <span className="text-[11px] text-slate-500 truncate flex-1">
                      {part.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemovePart(idx)}
                      className="text-rose-500 font-bold text-xs cursor-pointer"
                    >
                      🗑️
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleSaveMovieMeta}
                disabled={savingMeta}
                className="w-full bg-indigo-600 text-white font-black text-xs py-3 rounded-xl cursor-pointer"
              >
                {savingMeta
                  ? "Biri kubikwa..."
                  : "💾 Bika Impinduka kuri New Supabase"}
              </button>

              <form
                onSubmit={handleAppendMovieParts}
                className="pt-4 border-t space-y-3"
              >
                <div className="flex justify-between items-center gap-2">
                  <div>
                    <span className="text-xs font-extrabold block">
                      ➕ Ongeramo Parts Nshya (Videos):
                    </span>
                    <span className="text-[10px] font-mono text-indigo-700">
                      Target R2 folder: {targetR2FolderPath}/
                    </span>
                  </div>
                  <label className="bg-slate-900 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer shrink-0">
                    + Hitamo Amavidiyo
                    <input
                      type="file"
                      accept="video/*"
                      multiple
                      onChange={handleBatchFilesSelected}
                      className="hidden"
                    />
                  </label>
                </div>

                {stagedFiles.length > 0 && (
                  <div className="space-y-2 bg-slate-50 p-3 rounded-xl border">
                    {stagedFiles.map((item, idx) => (
                      <div
                        key={idx}
                        className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5 shadow-sm text-xs"
                      >
                        <div className="flex justify-between gap-2 font-bold">
                          <span className="truncate">
                            {item.name} — {item.file.name}
                          </span>
                          <span
                            className={
                              item.status === "completed"
                                ? "text-emerald-600 shrink-0"
                                : item.status === "waiting_prev"
                                ? "text-amber-600 shrink-0"
                                : "text-indigo-600 shrink-0"
                            }
                          >
                            {item.progressText}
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
                          />
                        </div>
                        {item.status === "uploading" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (pausedIndices.includes(idx)) {
                                setPausedIndices(
                                  pausedIndices.filter((i) => i !== idx)
                                );
                              } else {
                                setPausedIndices([...pausedIndices, idx]);
                                if (xhrRefs.current[idx])
                                  xhrRefs.current[idx].abort();
                              }
                            }}
                            className="bg-amber-100 hover:bg-amber-200 text-amber-800 text-[10px] font-extrabold px-3 py-1 rounded-lg cursor-pointer mt-1"
                          >
                            {pausedIndices.includes(idx)
                              ? "▶️ Resume"
                              : "⏸️ Pause"}
                          </button>
                        )}
                      </div>
                    ))}
                    {uploading && (
                      <p className="text-xs font-black text-indigo-700 text-center animate-pulse pt-1">
                        {progressText}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={uploading}
                      className="w-full bg-emerald-600 text-white font-black text-xs py-2 rounded-xl cursor-pointer mt-2"
                    >
                      {uploading
                        ? "Biri koherezwa..."
                        : `⬆️ Ohereza ${stagedFiles.length} Parts Nshya`}
                    </button>
                  </div>
                )}
              </form>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

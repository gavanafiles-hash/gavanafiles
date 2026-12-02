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
const CUSTOM_FOLDERS_STORAGE_KEY = "rebanova_series_custom_folders_v1";

interface EpisodeItem {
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

interface SeriesItem {
  id: string;
  title: string;
  folder_category?: string;
  translator?: string;
  poster_url?: string;
  trailer_url?: string;
  synopsis?: string;
  year?: string | number | null;
  episodes_data?: EpisodeItem[];
  downloads_count?: number;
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
  year: string;
  folderName: string;
  translator: string;
  subFolder: string;
}): string {
  const parts = [
    "files",
    "series",
    slugifySegment(params.year) || String(new Date().getFullYear()),
    slugifySegment(params.folderName) || "general",
    slugifySegment(params.translator),
    slugifySegment(params.subFolder),
  ].filter(Boolean);
  return parts.join("/");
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

export default function AdminSeriesManager() {
  const navigate = useNavigate();

  const [seriesList, setSeriesList] = useState<SeriesItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [openedSeriesId, setOpenedSeriesId] = useState<string | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<SeriesItem | null>(null);
  const [modalMode, setModalMode] = useState<"edit" | null>(null);

  // R2 Folder Builder state (folder imwe ihuriyeho ku rurimi/itsinda nka korea cyangwa america)
  const [availableFolders, setAvailableFolders] = useState<string[]>([
    "korea",
    "america",
    "chinese",
    "action",
    "drama",
  ]);
  const [newFolderInput, setNewFolderInput] = useState("");
  const [selectedFolder, setSelectedFolder] = useState("korea");
  const [uploadYear, setUploadYear] = useState(String(new Date().getFullYear()));
  const [uploadTranslator, setUploadTranslator] = useState("sanka");
  const [uploadSubFolder, setUploadSubFolder] = useState("series");

  // Edit modal fields
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editTranslator, setEditTranslator] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editPoster, setEditPoster] = useState("");
  const [editTrailer, setEditTrailer] = useState("");
  const [editSynopsis, setEditSynopsis] = useState("");
  const [editableEpisodes, setEditableEpisodes] = useState<EpisodeItem[]>([]);
  const [removedEpisodeUrls, setRemovedEpisodeUrls] = useState<string[]>([]);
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

  useEffect(() => {
    try {
      const saved = localStorage.getItem(CUSTOM_FOLDERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const normalized = parsed.map((f) => slugifySegment(String(f))).filter(Boolean);
          setAvailableFolders((prev) => Array.from(new Set([...normalized, ...prev])));
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }, []);

  const persistFolders = (folders: string[]) => {
    try {
      const normalized = Array.from(
        new Set(folders.map((f) => slugifySegment(f)).filter(Boolean))
      );
      localStorage.setItem(CUSTOM_FOLDERS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage write errors
    }
  };

  const showToast = (msg: string, duration = 3500) => {
    setNotification(msg);
    setTimeout(() => {
      setNotification((prev) => (prev === msg ? null : prev));
    }, duration);
  };

  const activeUploadFolderPath = useMemo(
    () =>
      composeR2FolderPath({
        year: uploadYear,
        folderName: selectedFolder,
        translator: uploadTranslator,
        subFolder: uploadSubFolder,
      }),
    [uploadYear, selectedFolder, uploadTranslator, uploadSubFolder]
  );

  const handleSelectSingleFolder = (folderRaw: string) => {
    const cleanFolder = slugifySegment(folderRaw) || "korea";
    setAvailableFolders((prev) => {
      const next = Array.from(new Set([cleanFolder, ...prev]));
      persistFolders(next);
      return next;
    });
    setSelectedFolder(cleanFolder);
    setEditCategory(cleanFolder);
  };

  const handleCreateFolder = () => {
    const slug = slugifySegment(newFolderInput);
    if (!slug) return;
    const next = Array.from(new Set([slug, ...availableFolders]));
    setAvailableFolders(next);
    persistFolders(next);
    setSelectedFolder(slug);
    setEditCategory(slug);
    setNewFolderInput("");
    showToast(`📁 Folder imwe "${slug}" izajya yakira ibijyanye na ${slug} byose!`);
  };

  const fetchSeriesList = async (currentSelectedId?: string | null) => {
    setLoadingList(true);
    try {
      const [oldRes, newRes] = await Promise.all([
        supabaseOld
          .from("media")
          .select("*")
          .eq("type", "series")
          .order("created_at", { ascending: false }),
        supabaseNew
          .from("media")
          .select("*")
          .eq("type", "series")
          .order("created_at", { ascending: false }),
      ]);

      const combined = [...(newRes.data || []), ...(oldRes.data || [])] as SeriesItem[];

      const uniqueMap = new Map<string, SeriesItem>();
      combined.forEach((item) => {
        const key = `${(item.title || "").toLowerCase().trim()}_series`;
        const existing = uniqueMap.get(key);
        if (!existing) {
          uniqueMap.set(key, item);
        } else {
          const itemTime = new Date(item.created_at || 0).getTime();
          const existingTime = new Date(existing.created_at || 0).getTime();
          if (itemTime > existingTime) {
            uniqueMap.set(key, item);
          }
        }
      });

      const unique = Array.from(uniqueMap.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setSeriesList(unique);

      const fromDbFolders = unique
        .map((s) => slugifySegment(s.folder_category || ""))
        .filter(Boolean);
      if (fromDbFolders.length > 0) {
        setAvailableFolders((prev) => Array.from(new Set([...prev, ...fromDbFolders])));
      }

      const targetId = currentSelectedId ?? selectedSeries?.id;
      if (targetId) {
        const updatedCurrent = unique.find((s) => String(s.id) === String(targetId));
        if (updatedCurrent) {
          setSelectedSeries(updatedCurrent);
          setEditableEpisodes(
            Array.isArray(updatedCurrent.episodes_data)
              ? [...updatedCurrent.episodes_data]
              : []
          );
        }
      }
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetch("/api/admin/session", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((session) => {
        if (!active) return;
        if (!session?.authenticated) navigate("/admin");
        else fetchSeriesList();
      })
      .catch(() => {
        if (active) navigate("/admin");
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const activeFolderSeries = useMemo(
    () => seriesList.find((s) => String(s.id) === String(openedSeriesId)) || null,
    [seriesList, openedSeriesId]
  );

  const filteredSeriesFolders = useMemo(() => {
    if (!searchQuery.trim()) return seriesList;
    const q = searchQuery.toLowerCase().trim();
    return seriesList.filter(
      (s) =>
        (s.title || "").toLowerCase().includes(q) ||
        (s.folder_category || "").toLowerCase().includes(q) ||
        (s.translator || "").toLowerCase().includes(q)
    );
  }, [searchQuery, seriesList]);

  const newestFirstEpisodes = useMemo(() => {
    const eps = activeFolderSeries?.episodes_data;
    if (!Array.isArray(eps) || eps.length === 0) return [];
    return eps.map((ep, originalIndex) => ({ ...ep, originalIndex })).reverse();
  }, [activeFolderSeries]);

  const openEditModal = (series: SeriesItem) => {
    const seriesFolder = slugifySegment(series.folder_category || "") || selectedFolder;
    setSelectedSeries(series);
    setEditTitle(series.title || "");
    setEditCategory(seriesFolder);
    setEditTranslator(series.translator || "Agasobanuye");
    setEditYear(series.year ? String(series.year) : String(new Date().getFullYear()));
    setEditPoster(series.poster_url || "");
    setEditTrailer(series.trailer_url || "");
    setEditSynopsis(series.synopsis || "");
    setEditableEpisodes(Array.isArray(series.episodes_data) ? [...series.episodes_data] : []);
    setRemovedEpisodeUrls([]);
    setSelectedFolder(seriesFolder);
    setUploadYear(series.year ? String(series.year) : String(new Date().getFullYear()));
    setUploadTranslator(slugifySegment(series.translator || "") || "sanka");
    setStagedFiles([]);
    setPausedIndices([]);
    setModalMode("edit");
  };

  const closeModal = () => {
    if (uploading || savingMeta) return;
    setModalMode(null);
    setSelectedSeries(null);
    setStagedFiles([]);
    setRemovedEpisodeUrls([]);
    setPausedIndices([]);
  };

  const upsertSeriesToNewDb = async (
    seriesId: string,
    payload: Record<string, unknown>,
    fallbackDownloads = 0
  ) => {
    const { data: existingNew } = await supabaseNew
      .from("media")
      .select("id")
      .eq("id", seriesId)
      .maybeSingle();

    if (existingNew) {
      return supabaseNew.from("media").update(payload).eq("id", seriesId);
    }

    return supabaseNew.from("media").insert([
      {
        ...payload,
        type: "series",
        downloads_count: fallbackDownloads,
        is_latest: true,
      },
    ]);
  };

  const handleSaveSeriesMeta = async () => {
    if (!selectedSeries) return;
    if (!editTitle.trim()) {
      alert("Izina rya Series ntirigomba kuba ubusa!");
      return;
    }

    const canonicalFolder = slugifySegment(editCategory) || selectedFolder || "korea";
    handleSelectSingleFolder(canonicalFolder);

    setSavingMeta(true);
    try {
      if (removedEpisodeUrls.length > 0) {
        await deleteUrlsFromR2(removedEpisodeUrls);
      }

      const updatePayload = {
        title: editTitle.trim(),
        folder_category: canonicalFolder,
        translator: editTranslator.trim() || "Agasobanuye",
        year: editYear.trim(),
        poster_url: editPoster.trim(),
        trailer_url: editTrailer.trim(),
        synopsis: editSynopsis.trim(),
        episodes_data: editableEpisodes,
        download_url:
          editableEpisodes[editableEpisodes.length - 1]?.url ||
          editableEpisodes[0]?.url ||
          "",
      };

      const { error } = await upsertSeriesToNewDb(
        selectedSeries.id,
        updatePayload,
        Number(selectedSeries.downloads_count) || 0
      );

      if (error) {
        throw new Error(error.message);
      }

      setRemovedEpisodeUrls([]);
      showToast(`✅ Series "${editTitle.trim()}" yavuguruwe muri folder "${canonicalFolder}"!`);
      await fetchSeriesList(selectedSeries.id);
      closeModal();
    } catch (err: any) {
      alert("❌ Habaye ikibazo: " + (err?.message || "Unknown error"));
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDeleteSeries = async (series: SeriesItem) => {
    if (!confirm(`Wifuza koko gusiba folder ya Series "${series.title}" no kuri R2?`)) {
      return;
    }

    try {
      const urlsToDelete = Array.isArray(series.episodes_data)
        ? series.episodes_data.map((ep) => ep.url).filter(Boolean)
        : [];
      await deleteUrlsFromR2(urlsToDelete);

      const { error } = await supabaseNew.from("media").delete().eq("id", series.id);
      if (error) {
        throw new Error(error.message);
      }

      showToast(`🗑️ Series "${series.title}" yasibwe kuri R2 no muri database!`);
      if (String(openedSeriesId) === String(series.id)) setOpenedSeriesId(null);
      if (String(selectedSeries?.id) === String(series.id)) closeModal();
      await fetchSeriesList();
    } catch (err: any) {
      alert("❌ Habaye ikibazo mu gusiba: " + (err?.message || "Unknown error"));
    }
  };

  const handleDeleteSingleEpisodeFromFolder = async (
    series: SeriesItem,
    originalIndex: number
  ) => {
    const currentEps = Array.isArray(series.episodes_data) ? series.episodes_data : [];
    const epToDelete = currentEps[originalIndex];
    if (!epToDelete) return;
    if (!confirm(`Wifuza gusiba "${epToDelete.name}" muri "${series.title}" no kuri R2?`)) {
      return;
    }

    try {
      await deleteUrlsFromR2([epToDelete.url]);

      const updated = currentEps.filter((_, i) => i !== originalIndex);
      const canonicalFolder =
        slugifySegment(series.folder_category || "") || selectedFolder || "korea";
      const { error } = await upsertSeriesToNewDb(
        series.id,
        {
          title: series.title,
          folder_category: canonicalFolder,
          translator: series.translator || "Agasobanuye",
          poster_url: series.poster_url || "",
          trailer_url: series.trailer_url || "",
          synopsis: series.synopsis || "",
          year: series.year || "",
          episodes_data: updated,
          download_url: updated[updated.length - 1]?.url || "",
        },
        Number(series.downloads_count) || 0
      );

      if (error) {
        throw new Error(error.message);
      }

      showToast(`🗑️ "${epToDelete.name}" yasibwe kuri R2 no muri "${series.title}"!`);
      await fetchSeriesList(series.id);
    } catch (err: any) {
      alert("❌ Habaye ikibazo: " + (err?.message || "Unknown error"));
    }
  };

  const handleEpisodeNameChange = (index: number, newName: string) => {
    setEditableEpisodes((prev) =>
      prev.map((ep, idx) => (idx === index ? { ...ep, name: newName } : ep))
    );
  };

  const handleRemoveEpisode = (index: number) => {
    if (!confirm("Wifuza gusiba iki gice (episode)?")) return;
    const target = editableEpisodes[index];
    if (target?.url) {
      setRemovedEpisodeUrls((prev) => Array.from(new Set([...prev, target.url])));
    }
    setEditableEpisodes((prev) => prev.filter((_, i) => i !== index));
  };

  const handleBatchFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !selectedSeries) return;

    const currentCount = editableEpisodes.length + stagedFiles.length;
    const newStaged: StagedFile[] = Array.from(files).map((file, index) => {
      const nextEpNum = currentCount + index + 1;
      const totalMb = (file.size / (1024 * 1024)).toFixed(1);
      return {
        name: `EP ${nextEpNum}`,
        file,
        status: "pending",
        progressText: `0 MB / ${totalMb} MB (0%)`,
        progressPercent: 0,
      };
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

  const handleAppendEpisodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeries || stagedFiles.length === 0) return;

    const canonicalFolder = slugifySegment(selectedFolder) || "korea";
    const folderPathForUpload = composeR2FolderPath({
      year: uploadYear,
      folderName: canonicalFolder,
      translator: uploadTranslator,
      subFolder: uploadSubFolder,
    });

    setUploading(true);
    completedSetRef.current = new Set();
    setProgressText(
      `Kohereza ebyiri ebyiri muri folder imwe (${folderPathForUpload})...`
    );

    const updatedEpisodesList = [...editableEpisodes];
    const orderedResults: (EpisodeItem | null)[] = stagedFiles.map(() => null);
    let nextDbCommitIndex = 0;

    const flushCompletedToSupabase = async () => {
      while (
        nextDbCommitIndex < stagedFiles.length &&
        orderedResults[nextDbCommitIndex] !== null
      ) {
        const entry = orderedResults[nextDbCommitIndex]!;
        updatedEpisodesList.push(entry);

        const { error } = await upsertSeriesToNewDb(
          selectedSeries.id,
          {
            title: editTitle.trim() || selectedSeries.title,
            folder_category: canonicalFolder,
            translator: editTranslator.trim() || selectedSeries.translator || "Agasobanuye",
            poster_url: editPoster.trim() || selectedSeries.poster_url || "",
            trailer_url: editTrailer.trim() || selectedSeries.trailer_url || "",
            synopsis: editSynopsis.trim() || selectedSeries.synopsis || "",
            year: editYear.trim() || uploadYear || "",
            episodes_data: [...updatedEpisodesList],
            download_url: entry.url,
          },
          Number(selectedSeries.downloads_count) || 0
        );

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
            folderPath: folderPathForUpload,
            mediaType: "series",
            year: uploadYear,
            folderName: canonicalFolder,
            translator: uploadTranslator,
            subFolder: uploadSubFolder,
          }),
        });

        if (!presRes.ok) {
          throw new Error(`Gushaka Presigned URL byanze kuri ${item.name}.`);
        }
        const presData = await presRes.json();
        const uploadUrl = presData.uploadUrl || presData.presignedUrl;
        const publicUrl = presData.publicUrl || presData.fileUrl;

        if (!uploadUrl || !publicUrl) {
          throw new Error(`Amakuru ya upload ntiyuzuye kuri ${item.name}.`);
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
                const percent = Math.min(
                  100,
                  Math.round((currentLoaded / item.file.size) * 100)
                );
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

        const cleanEpName = item.name.trim() || `EP ${updatedEpisodesList.length + 1}`;
        orderedResults[i] = { name: cleanEpName, url: publicUrl };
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
            setProgressText(`Kohereza muri folder imwe (${folderPathForUpload})...`);
            await uploadSingleFileWithControls(currentIdx);
          }
        });

      await Promise.all(workers);

      showToast(
        `🎉 Episodes nshya zagiye muri folder imwe "${folderPathForUpload}"!`
      );
      setEditableEpisodes(updatedEpisodesList);
      setStagedFiles([]);
      setUploading(false);
      setProgressText("");
      await fetchSeriesList(selectedSeries.id);
    } catch (err: any) {
      alert("❌ Habaye ikibazo: " + (err?.message || "Unknown error"));
      setUploading(false);
      setProgressText("");
    }
  };

  const totalSeriesDownloads = useMemo(
    () =>
      seriesList.reduce((sum, s) => sum + (Number(s.downloads_count) || 0), 0),
    [seriesList]
  );

  const totalEpisodesCount = useMemo(
    () =>
      seriesList.reduce(
        (sum, s) => sum + (Array.isArray(s.episodes_data) ? s.episodes_data.length : 0),
        0
      ),
    [seriesList]
  );

  return (
    <AdminShell active="series">
      <div className="space-y-6 text-slate-900">
        {/* HEADER */}
        <div className="bg-white border border-slate-200/90 p-5 sm:p-6 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 bg-violet-600 rounded-xl flex items-center justify-center text-white font-black text-xl shadow-md shadow-violet-200">
              📺
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900">
                Series Folders Manager (Single Folder per Group)
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                {seriesList.length} Series • {totalEpisodesCount} Episodes • Total
                Downloads:{" "}
                <span className="text-emerald-600 font-extrabold">
                  {totalSeriesDownloads.toLocaleString()}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            {!openedSeriesId && (
              <input
                type="text"
                placeholder="🔍 Shakisha folder ya series..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="flex-1 md:w-64 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
              />
            )}
            <button
              type="button"
              onClick={() => navigate("/admin/dashboard")}
              className="bg-violet-600 hover:bg-violet-500 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer transition shadow-sm"
            >
              + Upload Series
            </button>
          </div>
        </div>

        {/* R2 SINGLE FOLDER GROUP PANEL */}
        <div className="bg-white border border-slate-200/90 p-5 rounded-2xl shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <span>🗂️</span> Folder Imwe Ihuriyeho (Urugero: korea cyangwa america)
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                Ibyo muri <strong>{selectedFolder}</strong> byose bijya muri folder imwe ihamye ya R2.
              </p>
            </div>
            <span className="text-[11px] font-mono font-bold bg-violet-50 text-violet-700 border border-violet-200 px-3 py-1 rounded-xl truncate max-w-full">
              {activeUploadFolderPath}/
            </span>
          </div>

          {/* Quick single-folder pills */}
          <div className="flex flex-wrap gap-1.5">
            {availableFolders.map((folderName) => {
              const active = selectedFolder === folderName;
              return (
                <button
                  type="button"
                  key={folderName}
                  onClick={() => handleSelectSingleFolder(folderName)}
                  className={`text-xs font-extrabold px-3.5 py-1.5 rounded-xl border cursor-pointer transition ${
                    active
                      ? "bg-violet-600 text-white border-violet-600 shadow-sm"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  📁 {folderName}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">
                Folder Ihuriyeho
              </label>
              <select
                value={selectedFolder}
                onChange={(e) => handleSelectSingleFolder(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
              >
                {availableFolders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">Umwaka</label>
              <input
                type="text"
                value={uploadYear}
                onChange={(e) => setUploadYear(e.target.value)}
                placeholder="2026"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">
                Folder y'Umusobanuzi
              </label>
              <input
                type="text"
                value={uploadTranslator}
                onChange={(e) => setUploadTranslator(e.target.value)}
                placeholder="sanka"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">
                Sub-folder (R2)
              </label>
              <input
                type="text"
                value={uploadSubFolder}
                onChange={(e) => setUploadSubFolder(e.target.value)}
                placeholder="series"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">
                Kora Folder Nshya
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newFolderInput}
                  onChange={(e) => setNewFolderInput(e.target.value)}
                  placeholder="urugero: korea..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
                />
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold px-3 py-2 rounded-xl cursor-pointer shrink-0"
                >
                  + Add
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* TOAST NOTIFICATION */}
        {notification && (
          <div
            role="status"
            className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm p-3.5 rounded-xl text-center font-bold shadow-sm"
          >
            {notification}
          </div>
        )}

        {/* BREADCRUMB */}
        <div className="flex items-center justify-between bg-white border border-slate-200/80 px-4 py-3 rounded-xl text-xs font-bold shadow-sm">
          <div className="flex items-center gap-2 text-slate-600">
            <button
              type="button"
              onClick={() => setOpenedSeriesId(null)}
              className={`hover:text-violet-600 cursor-pointer flex items-center gap-1.5 ${
                !openedSeriesId ? "text-violet-600 font-black" : ""
              }`}
            >
              <span>📁</span>
              <span>All Series ({seriesList.length})</span>
            </button>

            {activeFolderSeries && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-slate-900 font-black">
                  {activeFolderSeries.title}
                </span>
              </>
            )}
          </div>

          {openedSeriesId && (
            <button
              type="button"
              onClick={() => setOpenedSeriesId(null)}
              className="text-violet-600 hover:text-violet-800 font-extrabold cursor-pointer"
            >
              ← Subira kuri Series
            </button>
          )}
        </div>

        {/* SERIES FOLDERS LIST */}
        {!activeFolderSeries && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200/80 flex justify-between items-center text-[11px] font-extrabold uppercase text-slate-500">
              <span>Izina rya Series</span>
              <span>Folder, Episodes & Actions</span>
            </div>

            {loadingList ? (
              <div className="p-10 text-center text-xs font-bold text-slate-400">
                Biri gukurura ama-series...
              </div>
            ) : filteredSeriesFolders.length === 0 ? (
              <div className="p-10 text-center text-xs font-bold text-slate-500">
                Nta series yabonetse.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredSeriesFolders.map((series) => {
                  const epCount = Array.isArray(series.episodes_data)
                    ? series.episodes_data.length
                    : 0;
                  const folderSlug = slugifySegment(series.folder_category || "") || "general";
                  return (
                    <div
                      key={series.id}
                      className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-5 py-4 hover:bg-violet-50/40 transition group"
                    >
                      <div
                        onClick={() => setOpenedSeriesId(series.id)}
                        className="flex items-center gap-3.5 min-w-0 flex-1 cursor-pointer"
                      >
                        <img
                          src={series.poster_url || FALLBACK_POSTER}
                          alt={series.title}
                          loading="lazy"
                          onError={(e) => {
                            if (
                              e.currentTarget.src !==
                              window.location.origin + FALLBACK_POSTER
                            ) {
                              e.currentTarget.src = FALLBACK_POSTER;
                            }
                          }}
                          className="w-11 h-14 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-black text-sm text-slate-900 group-hover:text-violet-700 truncate">
                            {series.title}
                          </p>
                          <p className="text-[11px] text-slate-500 font-medium truncate">
                            Folder:{" "}
                            <strong className="font-mono text-violet-700">
                              {folderSlug}
                            </strong>{" "}
                            • Umusobanuzi:{" "}
                            <strong className="text-slate-700">
                              {series.translator || "Agasobanuye"}
                            </strong>
                            {series.year ? ` • ${series.year}` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
                        <span className="text-xs font-extrabold text-violet-700 bg-violet-50 px-2.5 py-1 rounded-lg border border-violet-100">
                          {epCount} EPs
                        </span>
                        <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-100">
                          📥 {(Number(series.downloads_count) || 0).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenedSeriesId(series.id)}
                          className="bg-slate-100 hover:bg-violet-100 text-slate-700 font-bold px-3 py-1.5 rounded-lg cursor-pointer text-[11px] transition"
                        >
                          📂 Open
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(series)}
                          className="bg-violet-600 hover:bg-violet-500 text-white font-bold px-3 py-1.5 rounded-lg cursor-pointer text-[11px] transition"
                        >
                          ✏️ Edit / +EP
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSeries(series)}
                          aria-label={`Delete ${series.title}`}
                          className="bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold px-2.5 py-1.5 rounded-lg cursor-pointer text-[11px] transition"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* SINGLE SERIES EPISODES VIEW */}
        {activeFolderSeries && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 bg-slate-50 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <img
                  src={activeFolderSeries.poster_url || FALLBACK_POSTER}
                  alt={activeFolderSeries.title}
                  onError={(e) => {
                    if (
                      e.currentTarget.src !==
                      window.location.origin + FALLBACK_POSTER
                    ) {
                      e.currentTarget.src = FALLBACK_POSTER;
                    }
                  }}
                  className="w-12 h-16 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                />
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {activeFolderSeries.title}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Episodes {newestFirstEpisodes.length} (Iheruka iba hejuru) • Folder:{" "}
                    <strong className="font-mono text-violet-700">
                      {slugifySegment(activeFolderSeries.folder_category || "") || "general"}
                    </strong>{" "}
                    • {activeFolderSeries.translator || "Agasobanuye"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openEditModal(activeFolderSeries)}
                className="bg-violet-600 hover:bg-violet-500 text-white font-bold px-3.5 py-2 rounded-xl cursor-pointer text-xs transition shrink-0"
              >
                ✏️ Edit & Ongeramo Episodes
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500 uppercase font-extrabold text-[10px] border-b">
                  <tr>
                    <th className="py-3 px-5">Episode</th>
                    <th className="py-3 px-4">Video Link (R2)</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {newestFirstEpisodes.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="py-8 text-center text-slate-400 font-bold"
                      >
                        Nta episode irimo muri iyi series.
                      </td>
                    </tr>
                  ) : (
                    newestFirstEpisodes.map((ep) => (
                      <tr key={ep.originalIndex} className="hover:bg-slate-50">
                        <td className="py-3.5 px-5 font-black text-slate-900 text-sm">
                          🎞️ {ep.name}
                        </td>
                        <td className="py-3.5 px-4 text-violet-600 font-semibold truncate max-w-md">
                          {ep.url}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              handleDeleteSingleEpisodeFromFolder(
                                activeFolderSeries,
                                ep.originalIndex
                              )
                            }
                            className="bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold px-2.5 py-1.5 rounded text-[11px] cursor-pointer transition"
                          >
                            🗑️ Siba EP
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* EDIT & APPEND EPISODES MODAL */}
      {modalMode === "edit" && selectedSeries && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl my-8 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-100 pb-4">
              <h3 className="text-lg font-black text-slate-900">
                Hindura Series: {selectedSeries.title}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                disabled={uploading || savingMeta}
                className="font-bold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg cursor-pointer disabled:opacity-40"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Izina rya Series
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Umwaka</label>
                  <input
                    type="text"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Folder Ihuriyeho (Single Folder)
                  </label>
                  <select
                    value={editCategory}
                    onChange={(e) => handleSelectSingleFolder(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900"
                  >
                    {availableFolders.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Umusobanuzi
                  </label>
                  <input
                    type="text"
                    value={editTranslator}
                    onChange={(e) => setEditTranslator(e.target.value)}
                    className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Poster Image URL
                </label>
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
                    className="w-11 h-14 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0"
                  />
                  <input
                    type="url"
                    placeholder="https://..."
                    value={editPoster}
                    onChange={(e) => setEditPoster(e.target.value)}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Trailer URL (Optional)
                </label>
                <input
                  type="url"
                  placeholder="https://youtube.com/watch?v=..."
                  value={editTrailer}
                  onChange={(e) => setEditTrailer(e.target.value)}
                  className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Synopsis (Optional)
                </label>
                <textarea
                  rows={2}
                  value={editSynopsis}
                  onChange={(e) => setEditSynopsis(e.target.value)}
                  className="w-full mt-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-medium text-slate-900"
                />
              </div>

              <div className="space-y-2 pt-2">
                <label className="text-xs font-extrabold uppercase text-slate-600">
                  Episodes zihari ({editableEpisodes.length}):
                </label>
                {editableEpisodes.map((ep, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200"
                  >
                    <input
                      type="text"
                      value={ep.name}
                      onChange={(e) => handleEpisodeNameChange(idx, e.target.value)}
                      className="w-28 bg-white border border-slate-200 rounded px-2 py-1 text-xs font-bold text-slate-900"
                    />
                    <span className="text-[11px] text-slate-500 truncate flex-1">
                      {ep.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveEpisode(idx)}
                      className="text-rose-500 hover:text-rose-700 font-bold text-xs px-1.5 cursor-pointer"
                    >
                      🗑️
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleSaveSeriesMeta}
                disabled={savingMeta || uploading}
                className="w-full bg-violet-600 hover:bg-violet-500 text-white font-black text-xs py-3 rounded-xl cursor-pointer transition disabled:opacity-50"
              >
                {savingMeta ? "Biri kubikwa..." : "💾 Bika Impinduka"}
              </button>

              <form
                onSubmit={handleAppendEpisodes}
                className="pt-4 border-t border-slate-100 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
                  <div>
                    <span className="text-xs font-extrabold text-slate-800 block">
                      ➕ Ongeramo Episodes Nshya:
                    </span>
                    <span className="text-[10px] font-mono text-violet-700">
                      Target single folder: {activeUploadFolderPath}/
                    </span>
                  </div>
                  <label className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer transition shrink-0">
                    + Hitamo Amavidiyo
                    <input
                      type="file"
                      accept="video/*"
                      multiple
                      disabled={uploading}
                      onChange={handleBatchFilesSelected}
                      className="hidden"
                    />
                  </label>
                </div>

                {stagedFiles.length > 0 && (
                  <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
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
                                : "text-violet-600 shrink-0"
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
                                : "bg-violet-600"
                            }`}
                            style={{ width: `${item.progressPercent}%` }}
                          />
                        </div>
                        {item.status === "uploading" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (pausedIndices.includes(idx)) {
                                setPausedIndices((prev) =>
                                  prev.filter((i) => i !== idx)
                                );
                              } else {
                                setPausedIndices((prev) => [...prev, idx]);
                                xhrRefs.current[idx]?.abort();
                              }
                            }}
                            className="bg-amber-100 hover:bg-amber-200 text-amber-800 text-[10px] font-extrabold px-3 py-1 rounded-lg cursor-pointer mt-1"
                          >
                            {pausedIndices.includes(idx) ? "▶️ Resume" : "⏸️ Pause"}
                          </button>
                        )}
                      </div>
                    ))}
                    {uploading && (
                      <p className="text-xs font-black text-violet-700 text-center animate-pulse pt-1">
                        {progressText}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={uploading}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs py-2.5 rounded-xl cursor-pointer mt-2 transition disabled:opacity-50"
                    >
                      {uploading
                        ? "Biri koherezwa..."
                        : `⬆️ Ohereza ${stagedFiles.length} Episodes Nshya`}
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

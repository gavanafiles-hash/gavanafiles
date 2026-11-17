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

interface StagedFile {
  name: string;
  file: File;
  status: "pending" | "uploading" | "completed" | "error";
  progressText: string;
  progressPercent: number;
}

interface SeriesItem {
  id: string;
  title: string;
  folder_category: string;
  translator: string;
  poster_url?: string;
  trailer_url?: string;
  synopsis?: string;
  year?: string;
  episodes_data: { name: string; url: string }[];
  downloads_count: number;
  created_at: string;
}

export default function AdminSeriesManager() {
  const navigate = useNavigate();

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

  const [seriesList, setSeriesList] = useState<SeriesItem[]>([]);
  const [openedSeriesId, setOpenedSeriesId] = useState<string | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<SeriesItem | null>(null);
  const [modalMode, setModalMode] = useState<"edit" | null>(null);

  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editTranslator, setEditTranslator] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editPoster, setEditPoster] = useState("");
  const [editTrailer, setEditTrailer] = useState("");
  const [editSynopsis, setEditSynopsis] = useState("");
  const [editableEpisodes, setEditableEpisodes] = useState<{ name: string; url: string }[]>([]);
  const [savingMeta, setSavingMeta] = useState(false);

  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [notification, setNotification] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [pausedIndices, setPausedIndices] = useState<number[]>([]);
  const xhrRefs = useRef<{ [key: number]: XMLHttpRequest }>({});

  const fetchSeriesList = async () => {
    const [oldRes, newRes] = await Promise.all([
      supabaseOld.from("media").select("*").eq("type", "series").order("created_at", { ascending: false }),
      supabaseNew.from("media").select("*").eq("type", "series").order("created_at", { ascending: false }),
    ]);

    const combined = [...(newRes.data || []), ...(oldRes.data || [])];
    const unique = Array.from(new Map(combined.map((item) => [item.id, item])).values()) as SeriesItem[];
    setSeriesList(unique);

    if (selectedSeries) {
      const updatedCurrent = unique.find((s) => s.id === selectedSeries.id);
      if (updatedCurrent) {
        setSelectedSeries(updatedCurrent);
        setEditableEpisodes(updatedCurrent.episodes_data || []);
      }
    }
  };

  const activeFolderSeries = useMemo(
    () => seriesList.find((s) => s.id === openedSeriesId) || null,
    [seriesList, openedSeriesId]
  );

  const filteredSeriesFolders = useMemo(() => {
    if (!searchQuery.trim()) return seriesList;
    const q = searchQuery.toLowerCase();
    return seriesList.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.folder_category.toLowerCase().includes(q) ||
        s.translator.toLowerCase().includes(q)
    );
  }, [searchQuery, seriesList]);

  const newestFirstEpisodes = useMemo(() => {
    if (!activeFolderSeries?.episodes_data) return [];
    return activeFolderSeries.episodes_data
      .map((ep, originalIndex) => ({ ...ep, originalIndex }))
      .reverse();
  }, [activeFolderSeries]);

  const openEditModal = (series: SeriesItem) => {
    setSelectedSeries(series);
    setEditTitle(series.title);
    setEditCategory(series.folder_category);
    setEditTranslator(series.translator);
    setEditYear(series.year || new Date().getFullYear().toString());
    setEditPoster(series.poster_url || "");
    setEditTrailer(series.trailer_url || "");
    setEditSynopsis(series.synopsis || "");
    setEditableEpisodes(series.episodes_data ? [...series.episodes_data] : []);
    setStagedFiles([]);
    setModalMode("edit");
  };

  const closeModal = () => {
    if (uploading || savingMeta) return;
    setModalMode(null);
    setSelectedSeries(null);
    setStagedFiles([]);
  };

  const handleSaveSeriesMeta = async () => {
    if (!selectedSeries) return;
    if (!editTitle.trim()) {
      alert("Izina rya Series ntirigomba kuba ubusa!");
      return;
    }

    setSavingMeta(true);
    const updatePayload = {
      title: editTitle.trim(),
      folder_category: editCategory.trim(),
      translator: editTranslator.trim(),
      year: editYear.trim(),
      poster_url: editPoster.trim(),
      trailer_url: editTrailer.trim(),
      synopsis: editSynopsis.trim(),
      episodes_data: editableEpisodes,
      download_url: editableEpisodes[editableEpisodes.length - 1]?.url || editableEpisodes[0]?.url || "",
    };

    // Niba iyi series yari iya Old Database (id yayo itari muri New), tuyikorera uburyo bwo kuyimuriira cyangwa kuyibyaza muri New Supabase (upsert/insert) cyangwa tukayivugurura niba isanzwe muri New Supabase.
    // Hano dukoresha upsert cyangwa update ukurikije niba yari isanzwe muri New.
    let error = null;
    
    // Reba niba isanzwe muri New Supabase
    const { data: existingNew } = await supabaseNew.from("media").select("id").eq("id", selectedSeries.id).single();

    if (existingNew) {
      const res = await supabaseNew.from("media").update(updatePayload).eq("id", selectedSeries.id);
      error = res.error;
    } else {
      // Niba yari iya Old DB kandi igiye kuvugururwa cyangwa kongerwaho, tuyandika muri New Supabase nka record nshya (cyangwa tuyihuza)
      const { error: insError } = await supabaseNew.from("media").insert([{
        ...updatePayload,
        type: "series",
        downloads_count: selectedSeries.downloads_count || 0,
        is_latest: true
      }]);
      error = insError;
    }

    setSavingMeta(false);

    if (error) {
      alert("❌ Habaye ikibazo mu kuvugurura: " + error.message);
    } else {
      setNotification(`✅ Series "${editTitle}" yavuguruwe neza muri New Supabase!`);
      await fetchSeriesList();
      closeModal();
      setTimeout(() => setNotification(null), 3500);
    }
  };

  const handleDeleteSeries = async (series: SeriesItem) => {
    if (!confirm(`Wifuza koko gusiba folder ya Series "${series.title}" burundu?`)) return;

    const { error } = await supabaseNew.from("media").delete().eq("id", series.id);
    if (error) {
      alert("❌ Habaye ikibazo mu gusiba: " + error.message);
    } else {
      setNotification(`🗑️ Series "${series.title}" yasibwe!`);
      if (openedSeriesId === series.id) setOpenedSeriesId(null);
      if (selectedSeries?.id === series.id) closeModal();
      fetchSeriesList();
      setTimeout(() => setNotification(null), 3500);
    }
  };

  const handleDeleteSingleEpisodeFromFolder = async (series: SeriesItem, originalIndex: number) => {
    const epToDelete = series.episodes_data[originalIndex];
    if (!epToDelete) return;
    if (!confirm(`Wifuza gusiba "${epToDelete.name}" muri "${series.title}"?`)) return;

    const updated = series.episodes_data.filter((_, i) => i !== originalIndex);
    
    // Niba ari iya old DB, twemeza ko igiye muri New Supabase igihe ihinduwe
    const { data: existingNew } = await supabaseNew.from("media").select("id").eq("id", series.id).single();

    let error = null;
    if (existingNew) {
      const res = await supabaseNew.from("media").update({
        episodes_data: updated,
        download_url: updated[updated.length - 1]?.url || "",
      }).eq("id", series.id);
      error = res.error;
    } else {
      const res = await supabaseNew.from("media").insert([{
        title: series.title,
        type: "series",
        folder_category: series.folder_category,
        translator: series.translator,
        poster_url: series.poster_url,
        trailer_url: series.trailer_url,
        synopsis: series.synopsis,
        year: series.year,
        episodes_data: updated,
        download_url: updated[updated.length - 1]?.url || "",
        downloads_count: series.downloads_count || 0,
        is_latest: true
      }]);
      error = res.error;
    }

    if (error) {
      alert("❌ Habaye ikibazo: " + error.message);
    } else {
      setNotification(`🗑️ "${epToDelete.name}" yasibwe muri "${series.title}"!`);
      fetchSeriesList();
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleEpisodeNameChange = (index: number, newName: string) => {
    const updated = [...editableEpisodes];
    updated[index] = { ...updated[index], name: newName };
    setEditableEpisodes(updated);
  };

  const handleRemoveEpisode = (index: number) => {
    if (!confirm("Wifuza gusiba iki gice (episode)?")) return;
    setEditableEpisodes(editableEpisodes.filter((_, i) => i !== index));
  };

  const handleBatchFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !selectedSeries) return;

    const newStaged: StagedFile[] = [];
    const currentCount = editableEpisodes.length + stagedFiles.length;

    Array.from(files).forEach((file, index) => {
      const nextEpNum = currentCount + index + 1;
      newStaged.push({
        name: `EP ${nextEpNum}`,
        file,
        status: "pending",
        progressText: `0 MB / ${(file.size / (1024 * 1024)).toFixed(1)} MB (0%)`,
        progressPercent: 0,
      });
    });

    setStagedFiles([...stagedFiles, ...newStaged]);
    e.target.value = "";
  };

  const handleAppendEpisodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeries || stagedFiles.length === 0) return;

    setUploading(true);
    setProgressText(`Gutangira kohereza amavidiyo ${stagedFiles.length} (2 ziri gukora icyarimwe)...`);

    const updatedEpisodesList = [...editableEpisodes];

    try {
      const CONCURRENCY_LIMIT = 2;
      let currentIndex = 0;

      const uploadSingleFileWithControls = async (i: number): Promise<void> => {
        const item = stagedFiles[i];

        setStagedFiles((prev) =>
          prev.map((f, idx) =>
            idx === i ? { ...f, status: "uploading", progressText: "Gutegura link..." } : f
          )
        );

        const presRes = await fetch("/api/admin/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            fileName: item.file.name,
            fileType: item.file.type || "video/mp4",
          }),
        });

        if (!presRes.ok) throw new Error(`Gushaka Presigned URL byanze kuri ${item.name}.`);
        const presData = await presRes.json();
        const uploadUrl = presData.uploadUrl || presData.presignedUrl;
        const publicUrl = presData.publicUrl || presData.fileUrl;

        if (!uploadUrl) throw new Error(`Nta uploadUrl yabonetse kuri ${item.name}.`);

        let uploadedBytes = 0;

        while (uploadedBytes < item.file.size) {
          while (!navigator.onLine || pausedIndices.includes(i)) {
            await new Promise((r) => setTimeout(r, 1000));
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
          }

          const chunk = item.file.slice(uploadedBytes);

          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhrRefs.current[i] = xhr;

            xhr.open("PUT", uploadUrl);
            xhr.setRequestHeader("Content-Type", item.file.type || "video/mp4");
            xhr.setRequestHeader("Content-Range", `bytes ${uploadedBytes}-${item.file.size - 1}/${item.file.size}`);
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

            xhr.onerror = () => {
              reject(new Error("NetworkError"));
            };

            xhr.ontimeout = () => reject(new Error("Timeout"));
            xhr.send(chunk);
          }).catch((err) => {
            if (err.message === "NetworkError" || !navigator.onLine) {
              while (!navigator.onLine) {
                new Promise((r) => setTimeout(r, 2000));
              }
            } else {
              throw err;
            }
          });
        }

        updatedEpisodesList.push({ name: item.name, url: publicUrl });

        // HANO NI HO BIKORERWA: Niba ari iya old DB cyangwa new DB, ikomeza aho yari igeze cyangwa ikiyandika muri New Supabase ifite episodes nshya zose zihuranyije
        const { data: existingNew } = await supabaseNew.from("media").select("id").eq("id", selectedSeries.id).single();

        if (existingNew) {
          await supabaseNew
            .from("media")
            .update({
              episodes_data: updatedEpisodesList,
              download_url: publicUrl,
              is_latest: true,
            })
            .eq("id", selectedSeries.id);
        } else {
          // Niba yari iya Old DB, tuyinjiza muri New Supabase ifite izi episodes nshya zose zongeweho kugira ngo ikomereze aho yari igeze
          await supabaseNew
            .from("media")
            .insert([{
              title: selectedSeries.title,
              type: "series",
              folder_category: selectedSeries.folder_category,
              translator: selectedSeries.translator,
              poster_url: selectedSeries.poster_url,
              trailer_url: selectedSeries.trailer_url,
              synopsis: selectedSeries.synopsis,
              year: selectedSeries.year,
              episodes_data: updatedEpisodesList,
              download_url: publicUrl,
              downloads_count: selectedSeries.downloads_count || 0,
              is_latest: true
            }]);
        }

        setStagedFiles((prev) =>
          prev.map((f, idx) =>
            idx === i
              ? {
                  ...f,
                  status: "completed",
                  progressPercent: 100,
                  progressText: "Live kuri Website ✅",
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
            setProgressText(`Kohereza amavidiyo (2 ziri gukora icyarimwe)...`);
            await uploadSingleFileWithControls(currentIdx);
          }
        });

      await Promise.all(workers);

      setNotification(`🎉 Episodes nshya zongerewe kuri "${selectedSeries.title}" maze zibitswa muri New Supabase!`);
      setEditableEpisodes(updatedEpisodesList);
      setStagedFiles([]);
      setUploading(false);
      setProgressText("");
      fetchSeriesList();
      setTimeout(() => setNotification(null), 4000);
    } catch (err: any) {
      alert("❌ Habaye ikibazo: " + (err.message || "Unknown error"));
      setUploading(false);
      setProgressText("");
    }
  };

  const totalSeriesDownloads = seriesList.reduce(
    (sum, s) => sum + (Number(s.downloads_count) || 0),
    0
  );

  return (
    <AdminShell active="series">
      <div className="space-y-6 text-slate-900">
        <div className="bg-white border border-slate-200/90 p-5 sm:p-6 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 bg-violet-600 rounded-xl flex items-center justify-center text-white font-black text-xl shadow-md">
              📺
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900">
                Series Folders Manager
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Buri Series ni Folder yayo ({seriesList.length} Folders) • Total Downloads:{" "}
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
                className="flex-1 md:w-60 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-violet-500"
              />
            )}
            <button
              onClick={() => navigate("/admin/dashboard")}
              className="bg-violet-600 hover:bg-violet-500 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer"
            >
              + Upload Series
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
              onClick={() => setOpenedSeriesId(null)}
              className={`hover:text-violet-600 cursor-pointer flex items-center gap-1.5 ${
                !openedSeriesId ? "text-violet-600 font-black" : ""
              }`}
            >
              <span>📁</span>
              <span>All Series Folders ({seriesList.length})</span>
            </button>

            {activeFolderSeries && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-slate-900 font-black">{activeFolderSeries.title}</span>
              </>
            )}
          </div>

          {openedSeriesId && (
            <button
              type="button"
              onClick={() => setOpenedSeriesId(null)}
              className="text-violet-600 hover:text-violet-800 font-extrabold cursor-pointer"
            >
              ← Subira kuri Series Folders
            </button>
          )}
        </div>

        {!activeFolderSeries && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200/80 flex justify-between items-center text-[11px] font-extrabold uppercase text-slate-500">
              <span>Izina rya Series (Folder)</span>
              <span>Episodes, Downloads & Actions</span>
            </div>

            <div className="divide-y divide-slate-100">
              {filteredSeriesFolders.map((series) => (
                <div
                  key={series.id}
                  className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-5 py-4 hover:bg-violet-50/40 transition group"
                >
                  <div
                    onClick={() => setOpenedSeriesId(series.id)}
                    className="flex items-center gap-3.5 min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-xl bg-violet-100 text-violet-600 flex items-center justify-center text-xl">
                      📁
                    </div>
                    <div className="min-w-0">
                      <p className="font-black text-sm text-slate-900 group-hover:text-violet-700 truncate">
                        {series.title}
                      </p>
                      <p className="text-[11px] text-slate-500 font-medium">
                        {series.folder_category} • Umusobanuzi: <strong className="text-slate-700">{series.translator}</strong>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-3">
                    <span className="text-xs font-extrabold text-violet-700 bg-violet-50 px-2.5 py-1 rounded-lg">
                      {series.episodes_data?.length || 0} EPs
                    </span>
                    <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg">
                      📥 {(series.downloads_count || 0).toLocaleString()}
                    </span>
                    <button
                      onClick={() => setOpenedSeriesId(series.id)}
                      className="bg-slate-100 hover:bg-violet-100 text-slate-700 font-bold px-3 py-1.5 rounded-lg cursor-pointer text-[11px]"
                    >
                      📂 Open
                    </button>
                    <button
                      onClick={() => openEditModal(series)}
                      className="bg-violet-600 hover:bg-violet-500 text-white font-bold px-3 py-1.5 rounded-lg cursor-pointer text-[11px]"
                    >
                      ✏️ Edit / +EP
                    </button>
                    <button
                      onClick={() => handleDeleteSeries(series)}
                      className="bg-rose-50 text-rose-600 font-bold px-2.5 py-1.5 rounded-lg cursor-pointer text-[11px]"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeFolderSeries && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 bg-slate-50 border-b flex justify-between items-center">
              <div>
                <h2 className="text-base font-black text-slate-900">{activeFolderSeries.title}</h2>
                <p className="text-xs text-slate-500">Episodes {newestFirstEpisodes.length} (Iheruka iba hejuru)</p>
              </div>
              <button
                onClick={() => openEditModal(activeFolderSeries)}
                className="bg-violet-600 hover:bg-violet-500 text-white font-bold px-3.5 py-2 rounded-xl cursor-pointer text-xs"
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
                <tbody className="divide-y">
                  {newestFirstEpisodes.map((ep) => (
                    <tr key={ep.originalIndex} className="hover:bg-slate-50">
                      <td className="py-3.5 px-5 font-black text-slate-900 text-sm flex items-center gap-2">
                        🎞️ {ep.name}
                      </td>
                      <td className="py-3.5 px-4 text-violet-600 font-bold truncate max-w-md">{ep.url}</td>
                      <td className="py-3.5 px-5 text-right">
                        <button
                          onClick={() => handleDeleteSingleEpisodeFromFolder(activeFolderSeries, ep.originalIndex)}
                          className="bg-rose-50 text-rose-600 font-bold px-2.5 py-1.5 rounded text-[11px] cursor-pointer"
                        >
                          🗑️ Siba EP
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

      {modalMode === "edit" && selectedSeries && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl my-8 p-6 space-y-5">
            <div className="flex justify-between items-center border-b pb-4">
              <h3 className="text-lg font-black">Hindura Series: {selectedSeries.title}</h3>
              <button onClick={closeModal} className="font-bold text-slate-500 cursor-pointer">✕</button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold">Izina rya Series</label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full mt-1 bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-bold"
                />
              </div>

              <div className="space-y-2 pt-2">
                <label className="text-xs font-extrabold uppercase">Episodes zihari:</label>
                {editableEpisodes.map((ep, idx) => (
                  <div key={idx} className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border">
                    <input
                      type="text"
                      value={ep.name}
                      onChange={(e) => handleEpisodeNameChange(idx, e.target.value)}
                      className="w-28 bg-white border rounded px-2 py-1 text-xs font-bold"
                    />
                    <span className="text-[11px] text-slate-500 truncate flex-1">{ep.url}</span>
                    <button onClick={() => handleRemoveEpisode(idx)} className="text-rose-500 font-bold text-xs">🗑️</button>
                  </div>
                ))}
              </div>

              <button
                onClick={handleSaveSeriesMeta}
                disabled={savingMeta}
                className="w-full bg-violet-600 text-white font-black text-xs py-3 rounded-xl cursor-pointer"
              >
                {savingMeta ? "Biri kubikwa..." : "💾 Bika Impinduka kuri New Supabase"}
              </button>

              <form onSubmit={handleAppendEpisodes} className="pt-4 border-t space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-extrabold">➕ Ongeramo Episodes Nshya:</span>
                  <label className="bg-slate-900 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer">
                    + Hitamo Amavidiyo
                    <input type="file" accept="video/*" multiple onChange={handleBatchFilesSelected} className="hidden" />
                  </label>
                </div>

                {stagedFiles.length > 0 && (
                  <div className="space-y-2 bg-slate-50 p-3 rounded-xl border">
                    {stagedFiles.map((item, idx) => (
                      <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5 shadow-sm text-xs">
                        <div className="flex justify-between font-bold">
                          <span>{item.name} — {item.file.name}</span>
                          <span className="text-violet-600">{item.progressText}</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden border">
                          <div
                            className={`h-full transition-all ${
                              item.status === "completed" ? "bg-emerald-500" : "bg-violet-600"
                            }`}
                            style={{ width: `${item.progressPercent}%` }}
                          ></div>
                        </div>
                        {item.status === "uploading" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (pausedIndices.includes(idx)) {
                                setPausedIndices(pausedIndices.filter((i) => i !== idx));
                              } else {
                                setPausedIndices([...pausedIndices, idx]);
                                if (xhrRefs.current[idx]) xhrRefs.current[idx].abort();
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
                      className="w-full bg-emerald-600 text-white font-black text-xs py-2 rounded-xl cursor-pointer mt-2"
                    >
                      {uploading ? "Biri koherezwa..." : `⬆️ Ohereza ${stagedFiles.length} Episodes Nshya`}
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
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Cloud,
  FolderPlus,
  Upload,
  Search,
  Moon,
  Sun,
  LayoutGrid,
  List,
  HardDrive,
  Star,
  Trash2,
  Folder,
  FileVideo,
  FileAudio,
  FileImage,
  FileText,
  MoreVertical,
  Pencil,
  Download,
  Share2,
  RotateCcw,
  ChevronRight,
  Home,
  CheckSquare,
  Square,
  X,
  CheckCircle2,
  AlertCircle,
  Copy,
  Loader2,
  LogOut,
  Play,
  Pause,
  WifiOff,
  PlayCircle,
  Menu,
  Sparkles,
} from "lucide-react";

interface DriveFolder {
  name: string;
  prefix: string;
}

interface DriveFile {
  key: string;
  name: string;
  prefix: string;
  size: number;
  lastModified: string;
  url: string;
}

interface TrashedItem {
  key: string;
  originalKey: string;
  name: string;
  isFolder: boolean;
  size: number;
  lastModified: string;
  url: string;
}

interface MultipartPartRecord {
  PartNumber: number;
  ETag: string;
}

interface UploadQueueItem {
  id: string;
  file: File;
  targetFolder: string;
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  status: "queued" | "uploading" | "paused" | "done" | "error";
  error?: string;
  publicUrl?: string;
  uploadKey?: string;
  uploadId?: string;
  completedParts?: MultipartPartRecord[];
}

interface PersistedMultipartState {
  uploadKey: string;
  uploadId: string;
  completedParts: MultipartPartRecord[];
  loadedBytes: number;
  totalBytes: number;
  targetFolder: string;
  fileName: string;
  fileSize: number;
  updatedAt: number;
}

type NavSection = "my-drive" | "starred" | "storage" | "trash";

const SESSION_KEY = "rebanova_auth_session";
const STARRED_KEY = "rebanova_r2_starred_keys";
const MULTIPART_STATE_KEY = "rebanova_r2_multipart_resume_v1";

const FILE_CONCURRENCY = 2;
const PART_CONCURRENCY = 3;
const PART_SIZE = 16 * 1024 * 1024;
const MULTIPART_THRESHOLD = 25 * 1024 * 1024;
const MAX_PART_RETRIES = 5;
const MAX_UPLOAD_MB = 4096;

function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(
    sizes.length - 1,
    Math.floor(Math.log(bytes) / Math.log(k))
  );
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function getFileIcon(name: string) {
  const lower = String(name || "").toLowerCase();
  if (/\.(mp4|mkv|webm|mov|avi)$/.test(lower)) {
    return <FileVideo className="w-5 h-5 text-indigo-500" />;
  }
  if (/\.(mp3|wav|ogg|m4a|aac)$/.test(lower)) {
    return <FileAudio className="w-5 h-5 text-cyan-500" />;
  }
  if (/\.(png|jpg|jpeg|webp|gif)$/.test(lower)) {
    return <FileImage className="w-5 h-5 text-emerald-500" />;
  }
  return <FileText className="w-5 h-5 text-slate-500" />;
}

function buildWatchPath(keyOrUrl: string) {
  return `/watch?v=${encodeURIComponent(keyOrUrl)}`;
}

function buildFullWatchUrl(keyOrUrl: string) {
  if (typeof window === "undefined") return buildWatchPath(keyOrUrl);
  return `${window.location.origin}${buildWatchPath(keyOrUrl)}`;
}

async function safeParseJson(res: Response) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function getResumeFingerprint(file: File, targetFolder: string) {
  return `${targetFolder}::${file.name}::${file.size}::${file.lastModified || 0}`;
}

function readMultipartResumeMap(): Record<string, PersistedMultipartState> {
  try {
    const raw = window.localStorage.getItem(MULTIPART_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveMultipartResumeState(
  fingerprint: string,
  state: PersistedMultipartState
) {
  try {
    const current = readMultipartResumeMap();
    current[fingerprint] = state;
    window.localStorage.setItem(MULTIPART_STATE_KEY, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

function clearMultipartResumeState(fingerprint: string) {
  try {
    const current = readMultipartResumeMap();
    if (fingerprint in current) {
      delete current[fingerprint];
      window.localStorage.setItem(MULTIPART_STATE_KEY, JSON.stringify(current));
    }
  } catch {
    // ignore storage errors
  }
}

export default function R2DriveRoute() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pauseAllRef = useRef<boolean>(false);
  const pausedIdsRef = useRef<string[]>([]);
  const xhrTableRef = useRef<Record<string, XMLHttpRequest[]>>({});
  const queueRef = useRef<UploadQueueItem[]>([]);
  const isUploadingRef = useRef<boolean>(false);

  const [authChecked, setAuthChecked] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  const [darkMode, setDarkMode] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [section, setSection] = useState<NavSection>("my-drive");
  const [currentPrefix, setCurrentPrefix] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [trashedItems, setTrashedItems] = useState<TrashedItem[]>([]);
  const [starredKeys, setStarredKeys] = useState<string[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  const [bucketStorageBytes, setBucketStorageBytes] = useState(0);
  const [bucketFilesCount, setBucketFilesCount] = useState(0);

  const [toast, setToast] = useState("");
  const [errorBanner, setErrorBanner] = useState("");
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [showFolderModal, setShowFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState("New Folder");
  const [enterFolderAfterCreate, setEnterFolderAfterCreate] = useState(true);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState("");

  const [folderToDelete, setFolderToDelete] = useState<DriveFolder | null>(
    null
  );
  const [deletingFolder, setDeletingFolder] = useState(false);
  const [deleteFolderError, setDeleteFolderError] = useState("");

  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadTargetFolder, setUploadTargetFolder] = useState("");
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [isUploadingQueue, setIsUploadingQueue] = useState(false);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    isUploadingRef.current = isUploadingQueue;
  }, [isUploadingQueue]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SESSION_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed?.username) {
        navigate("/", { replace: true });
        return;
      }
    } catch {
      navigate("/", { replace: true });
      return;
    }
    setAuthChecked(true);
  }, [navigate]);

  useEffect(() => {
    setUploadTargetFolder(currentPrefix);
  }, [currentPrefix]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STARRED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setStarredKeys(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const attachXhr = (itemId: string, xhr: XMLHttpRequest) => {
    const table = xhrTableRef.current;
    if (!table) return;
    if (!Array.isArray(table[itemId])) {
      table[itemId] = [];
    }
    table[itemId].push(xhr);
  };

  const detachXhr = (itemId: string, xhr: XMLHttpRequest) => {
    const table = xhrTableRef.current;
    if (!table || !Array.isArray(table[itemId])) return;
    table[itemId] = table[itemId].filter((item) => item !== xhr);
    if (table[itemId].length === 0) {
      delete table[itemId];
    }
  };

  const abortXhrsFor = (itemId: string) => {
    const table = xhrTableRef.current;
    if (!table || !Array.isArray(table[itemId])) return;
    const list = [...table[itemId]];
    delete table[itemId];
    for (const xhr of list) {
      try {
        xhr.abort();
      } catch {
        // ignore abort error
      }
    }
  };

  const isPausedNow = (itemId: string) => {
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return (
      Boolean(pauseAllRef.current) ||
      offline ||
      (Array.isArray(pausedIdsRef.current) &&
        pausedIdsRef.current.includes(itemId))
    );
  };

  const sendPartXhr = (
    itemId: string,
    partUrl: string,
    chunk: Blob,
    onChunkProgress: (loadedInPart: number) => void
  ): Promise<string> => {
    return new Promise((resolve, reject) => {
      if (isPausedNow(itemId)) {
        reject(new Error("PAUSED_OFFLINE"));
        return;
      }

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", partUrl, true);
      attachXhr(itemId, xhr);

      let doneFlag = false;
      const finish = (cb: () => void) => {
        if (doneFlag) return;
        doneFlag = true;
        detachXhr(itemId, xhr);
        cb();
      };

      xhr.upload.onprogress = (event) => {
        if (isPausedNow(itemId)) {
          try {
            xhr.abort();
          } catch {
            // ignore
          }
          finish(() => reject(new Error("PAUSED_OFFLINE")));
          return;
        }
        if (event.lengthComputable) {
          onChunkProgress(event.loaded);
        }
      };

      xhr.onload = () => {
        if (isPausedNow(itemId)) {
          finish(() => reject(new Error("PAUSED_OFFLINE")));
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          const rawEtag =
            xhr.getResponseHeader("ETag") || xhr.getResponseHeader("etag") || "";
          const cleanEtag = rawEtag.replace(/^"+|"+$/g, "");
          onChunkProgress(chunk.size);
          finish(() => resolve(cleanEtag || `part-${Date.now()}`));
        } else {
          finish(() =>
            reject(new Error(`Part upload yanze (HTTP ${xhr.status}).`))
          );
        }
      };

      xhr.onerror = () => finish(() => reject(new Error("PAUSED_OFFLINE")));
      xhr.onabort = () => finish(() => reject(new Error("PAUSED_OFFLINE")));

      try {
        xhr.send(chunk);
      } catch {
        finish(() => reject(new Error("PAUSED_OFFLINE")));
      }
    });
  };

  const uploadSmallFileXhr = (
    itemId: string,
    uploadUrl: string,
    file: File,
    onProgress: (loaded: number) => void
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      if (isPausedNow(itemId)) {
        reject(new Error("PAUSED_OFFLINE"));
        return;
      }

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl, true);
      if (file.type) {
        xhr.setRequestHeader("Content-Type", file.type);
      }
      attachXhr(itemId, xhr);

      let doneFlag = false;
      const finish = (cb: () => void) => {
        if (doneFlag) return;
        doneFlag = true;
        detachXhr(itemId, xhr);
        cb();
      };

      xhr.upload.onprogress = (event) => {
        if (isPausedNow(itemId)) {
          try {
            xhr.abort();
          } catch {
            // ignore
          }
          finish(() => reject(new Error("PAUSED_OFFLINE")));
          return;
        }
        if (event.lengthComputable) {
          onProgress(event.loaded);
        }
      };

      xhr.onload = () => {
        if (isPausedNow(itemId)) {
          finish(() => reject(new Error("PAUSED_OFFLINE")));
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(file.size);
          finish(() => resolve());
        } else {
          finish(() =>
            reject(new Error(`Upload yanze (HTTP ${xhr.status}).`))
          );
        }
      };

      xhr.onerror = () => finish(() => reject(new Error("PAUSED_OFFLINE")));
      xhr.onabort = () => finish(() => reject(new Error("PAUSED_OFFLINE")));

      try {
        xhr.send(file);
      } catch {
        finish(() => reject(new Error("PAUSED_OFFLINE")));
      }
    });
  };

  const handleLogout = () => {
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore storage errors
    }
    navigate("/", { replace: true });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  };

  const toggleStar = (key: string) => {
    setStarredKeys((prev) => {
      const next = prev.includes(key)
        ? prev.filter((k) => k !== key)
        : [...prev, key];
      try {
        window.localStorage.setItem(STARRED_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const loadDrive = async (targetPrefix = currentPrefix) => {
    setErrorBanner("");
    setOpenMenuKey(null);
    setSelectedKeys([]);

    try {
      const res = await fetch(
        `/api/r2-drive?mode=drive&prefix=${encodeURIComponent(targetPrefix)}`
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Byanze gusoma amadosiye kuri R2.");
      }
      setFolders(Array.isArray(data.folders) ? data.folders : []);
      setFiles(Array.isArray(data.files) ? data.files : []);
      if (typeof data.totalStorageBytes === "number") {
        setBucketStorageBytes(data.totalStorageBytes);
      }
      if (typeof data.totalFilesCount === "number") {
        setBucketFilesCount(data.totalFilesCount);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu gusoma R2.");
    }
  };

  const loadTrash = async () => {
    setErrorBanner("");
    setOpenMenuKey(null);
    setSelectedKeys([]);

    try {
      const res = await fetch(`/api/r2-drive?mode=trash`);
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Byanze gusoma Trash.");
      }
      setTrashedItems(Array.isArray(data.items) ? data.items : []);
      if (typeof data.totalStorageBytes === "number") {
        setBucketStorageBytes(data.totalStorageBytes);
      }
      if (typeof data.totalFilesCount === "number") {
        setBucketFilesCount(data.totalFilesCount);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu gusoma Trash.");
    }
  };

  useEffect(() => {
    if (!authChecked) return;
    if (section === "trash") {
      void loadTrash();
    } else {
      void loadDrive(currentPrefix);
    }
  }, [authChecked, section, currentPrefix]);

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFolderError("");
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setFolderError("Shyiramo izina rya folder.");
      return;
    }

    setCreatingFolder(true);
    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "create-folder",
          folderName: trimmed,
          parentPrefix: currentPrefix,
        }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Byanze gukora folder kuri R2.");
      }

      const createdPrefix: string = data?.folder?.prefix || "";
      const createdName: string = data?.folder?.name || trimmed;

      setShowFolderModal(false);
      setNewFolderName("New Folder");
      showToast(`Folder "${createdName}" yakozwe!`);

      if (enterFolderAfterCreate && createdPrefix) {
        setSection("my-drive");
        setCurrentPrefix(createdPrefix);
        setUploadTargetFolder(createdPrefix);
        setShowUploadPanel(true);
      } else {
        await loadDrive(currentPrefix);
      }
    } catch (err: any) {
      setFolderError(err?.message || "Ikosa mu gukora folder.");
    } finally {
      setCreatingFolder(false);
    }
  };

  const openDeleteFolderDialog = (folder: DriveFolder) => {
    setOpenMenuKey(null);
    setDeleteFolderError("");
    setFolderToDelete(folder);
  };

  const handleConfirmDeleteFolder = async () => {
    if (!folderToDelete || deletingFolder) return;
    setDeletingFolder(true);
    setDeleteFolderError("");

    const target = folderToDelete;
    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "delete-folder",
          prefix: target.prefix,
        }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Byanze gusiba folder kuri R2.");
      }

      const nextPrefix = currentPrefix.startsWith(target.prefix)
        ? ""
        : currentPrefix;
      setFolderToDelete(null);
      if (nextPrefix !== currentPrefix) {
        setCurrentPrefix(nextPrefix);
      }
      showToast(`Folder "${target.name}" yasibwe burundu.`);
      await loadDrive(nextPrefix);
    } catch (err: any) {
      setDeleteFolderError(err?.message || "Ikosa mu gusiba folder.");
    } finally {
      setDeletingFolder(false);
    }
  };

  const addFilesToQueue = (
    pickedFiles: File[],
    targetFolder = uploadTargetFolder
  ) => {
    if (!pickedFiles || pickedFiles.length === 0) return;
    const savedMap = readMultipartResumeMap();

    const newItems: UploadQueueItem[] = pickedFiles.map((file, idx) => {
      const fp = getResumeFingerprint(file, targetFolder);
      const saved = savedMap[fp];
      const resumedParts = Array.isArray(saved?.completedParts)
        ? saved.completedParts
        : [];
      const resumedLoaded =
        resumedParts.length > 0
          ? Math.min(file.size, resumedParts.length * PART_SIZE)
          : 0;
      const resumedPct =
        file.size > 0
          ? Math.min(100, Math.round((resumedLoaded / file.size) * 100))
          : 0;

      return {
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        targetFolder,
        progress: resumedPct,
        loadedBytes: resumedLoaded,
        totalBytes: file.size || 0,
        status: resumedParts.length > 0 ? "paused" : "queued",
        uploadKey: saved?.uploadKey,
        uploadId: saved?.uploadId,
        completedParts: resumedParts,
      };
    });

    setQueue((prev) => [...prev, ...newItems]);
  };

  const uploadSingleQueueItem = async (targetItem: UploadQueueItem) => {
    const id = targetItem.id;
    pausedIdsRef.current = pausedIdsRef.current.filter((x) => x !== id);

    const latestFromRef = queueRef.current.find((q) => q.id === id);
    const currentItem = latestFromRef || targetItem;
    const file = currentItem.file;
    const totalSize = Math.max(1, file.size || 0);
    const fingerprint = getResumeFingerprint(file, currentItem.targetFolder);

    if (MAX_UPLOAD_MB > 0 && file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                status: "error",
                loadedBytes: 0,
                progress: 0,
                error: `File exceeds ${MAX_UPLOAD_MB} MB limit.`,
              }
            : q
        )
      );
      return;
    }

    if (isPausedNow(id)) {
      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                status: "paused",
                error: "Paused — click Resume to continue.",
              }
            : q
        )
      );
      return;
    }

    setQueue((prev) =>
      prev.map((q) =>
        q.id === id
          ? {
              ...q,
              status: "uploading",
              error: undefined,
            }
          : q
      )
    );

    const updateItemProgress = (loaded: number) => {
      const clampedLoaded = Math.min(totalSize, Math.max(0, loaded));
      const pct = Math.min(100, Math.round((clampedLoaded / totalSize) * 100));
      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                loadedBytes: clampedLoaded,
                totalBytes: totalSize,
                progress: pct,
              }
            : q
        )
      );
    };

    try {
      if (file.size >= MULTIPART_THRESHOLD) {
        let uploadKey = currentItem.uploadKey || "";
        let uploadId = currentItem.uploadId || "";
        const completedMap = new Map<number, string>();

        for (const p of currentItem.completedParts || []) {
          if (p.PartNumber >= 1 && p.ETag) {
            completedMap.set(p.PartNumber, p.ETag);
          }
        }

        if (!uploadKey || !uploadId) {
          const createRes = await fetch("/api/r2-upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "multipart-create",
              fileName: file.name,
              fileType: file.type,
              folderPrefix: currentItem.targetFolder,
            }),
          });
          const createData = await safeParseJson(createRes);
          if (!createRes.ok || !createData?.uploadId || !createData?.key) {
            throw new Error(
              createData?.error || "Failed to initialize multipart upload."
            );
          }
          uploadKey = createData.key;
          uploadId = createData.uploadId;
        }

        const totalParts = Math.ceil(file.size / PART_SIZE);
        const partActiveLoaded = new Map<number, number>();

        const persistProgress = () => {
          const donePartsList: MultipartPartRecord[] = Array.from(
            completedMap.entries()
          )
            .sort((a, b) => a[0] - b[0])
            .map(([PartNumber, ETag]) => ({ PartNumber, ETag }));

          let completedBytes = 0;
          for (const partNum of completedMap.keys()) {
            const start = (partNum - 1) * PART_SIZE;
            const end = Math.min(file.size, start + PART_SIZE);
            completedBytes += end - start;
          }

          let activeBytes = 0;
          for (const [partNum, bytes] of partActiveLoaded.entries()) {
            if (!completedMap.has(partNum)) {
              activeBytes += bytes;
            }
          }

          const totalLoadedNow = Math.min(file.size, completedBytes + activeBytes);
          updateItemProgress(totalLoadedNow);

          setQueue((prev) =>
            prev.map((q) =>
              q.id === id
                ? {
                    ...q,
                    uploadKey,
                    uploadId,
                    completedParts: donePartsList,
                  }
                : q
            )
          );

          saveMultipartResumeState(fingerprint, {
            uploadKey,
            uploadId,
            completedParts: donePartsList,
            loadedBytes: totalLoadedNow,
            totalBytes: file.size,
            targetFolder: currentItem.targetFolder,
            fileName: file.name,
            fileSize: file.size,
            updatedAt: Date.now(),
          });
        };

        persistProgress();

        const pendingPartNumbers: number[] = [];
        for (let p = 1; p <= totalParts; p++) {
          if (!completedMap.has(p)) {
            pendingPartNumbers.push(p);
          }
        }

        let partCursor = 0;

        const runPartWorker = async () => {
          while (partCursor < pendingPartNumbers.length) {
            if (isPausedNow(id)) {
              throw new Error("PAUSED_OFFLINE");
            }
            const partNumber = pendingPartNumbers[partCursor++];
            if (!partNumber) break;

            const start = (partNumber - 1) * PART_SIZE;
            const end = Math.min(file.size, start + PART_SIZE);
            const chunk = file.slice(start, end);

            let etag = "";
            let attempt = 0;

            while (attempt < MAX_PART_RETRIES) {
              if (isPausedNow(id)) {
                throw new Error("PAUSED_OFFLINE");
              }
              attempt += 1;
              try {
                const urlRes = await fetch("/api/r2-upload", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "multipart-part-url",
                    key: uploadKey,
                    uploadId,
                    partNumber,
                  }),
                });
                const urlData = await safeParseJson(urlRes);
                if (!urlRes.ok || !urlData?.partUrl) {
                  throw new Error(urlData?.error || "Failed to get part URL.");
                }

                etag = await sendPartXhr(
                  id,
                  urlData.partUrl,
                  chunk,
                  (loadedInPart) => {
                    partActiveLoaded.set(partNumber, loadedInPart);
                    persistProgress();
                  }
                );
                break;
              } catch (partErr: any) {
                partActiveLoaded.delete(partNumber);
                persistProgress();

                if (partErr?.message === "PAUSED_OFFLINE" || isPausedNow(id)) {
                  throw new Error("PAUSED_OFFLINE");
                }
                if (attempt >= MAX_PART_RETRIES) {
                  throw partErr;
                }
                await new Promise((r) => setTimeout(r, 700 * attempt));
              }
            }

            partActiveLoaded.delete(partNumber);
            completedMap.set(partNumber, etag);
            persistProgress();
          }
        };

        const workers = Array.from(
          {
            length: Math.min(
              PART_CONCURRENCY,
              Math.max(1, pendingPartNumbers.length)
            ),
          },
          () => runPartWorker()
        );
        await Promise.all(workers);

        const finalParts = Array.from(completedMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([PartNumber, ETag]) => ({ PartNumber, ETag }));

        const completeRes = await fetch("/api/r2-upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "multipart-complete",
            key: uploadKey,
            uploadId,
            parts: finalParts,
          }),
        });
        const completeData = await safeParseJson(completeRes);
        if (!completeRes.ok) {
          throw new Error(
            completeData?.error || "Failed to complete multipart upload."
          );
        }

        clearMultipartResumeState(fingerprint);

        setQueue((prev) =>
          prev.map((q) =>
            q.id === id
              ? {
                  ...q,
                  status: "done",
                  progress: 100,
                  loadedBytes: file.size,
                  totalBytes: file.size,
                  uploadKey: completeData.key || uploadKey,
                  publicUrl: completeData.publicUrl,
                  completedParts: finalParts,
                }
              : q
          )
        );
        return;
      }

      const signRes = await fetch("/api/r2-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign",
          fileName: file.name,
          fileType: file.type,
          folderPrefix: currentItem.targetFolder,
        }),
      });
      const signData = await safeParseJson(signRes);
      if (!signRes.ok || !signData?.uploadUrl) {
        throw new Error(signData?.error || "Failed to get upload URL.");
      }

      await uploadSmallFileXhr(id, signData.uploadUrl, file, (loaded) =>
        updateItemProgress(loaded)
      );

      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                status: "done",
                progress: 100,
                loadedBytes: file.size,
                totalBytes: file.size,
                uploadKey: signData.key,
                publicUrl: signData.publicUrl,
              }
            : q
        )
      );
    } catch (err: any) {
      abortXhrsFor(id);
      const savedCompletedBytes =
        (queueRef.current.find((q) => q.id === id)?.completedParts?.length ||
          0) * PART_SIZE;
      const clampedSaved = Math.min(file.size, savedCompletedBytes);
      const clampedPct =
        file.size > 0
          ? Math.min(100, Math.round((clampedSaved / file.size) * 100))
          : 0;

      if (err?.message === "PAUSED_OFFLINE" || isPausedNow(id)) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === id
              ? {
                  ...q,
                  status: "paused",
                  loadedBytes:
                    file.size >= MULTIPART_THRESHOLD ? clampedSaved : 0,
                  progress: file.size >= MULTIPART_THRESHOLD ? clampedPct : 0,
                  error: "Paused — click Resume to continue.",
                }
              : q
          )
        );
        return;
      }

      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                status: "error",
                error: err?.message || "Upload failed.",
              }
            : q
        )
      );
    }
  };

  const runQueueWorkers = async (specificIds?: string[]) => {
    if (isUploadingRef.current) return;
    pauseAllRef.current = false;
    setIsUploadingQueue(true);
    isUploadingRef.current = true;
    setErrorBanner("");

    const candidateIds =
      Array.isArray(specificIds) && specificIds.length > 0
        ? specificIds
        : queueRef.current
            .filter(
              (item) =>
                item.status === "queued" ||
                item.status === "paused" ||
                item.status === "error"
            )
            .map((item) => item.id);

    pausedIdsRef.current = pausedIdsRef.current.filter(
      (id) => !candidateIds.includes(id)
    );

    let cursor = 0;

    const worker = async () => {
      while (!pauseAllRef.current && navigator.onLine) {
        const nextId = candidateIds[cursor++];
        if (!nextId) break;
        if (pausedIdsRef.current.includes(nextId)) continue;
        const latestItem = queueRef.current.find((q) => q.id === nextId);
        if (!latestItem || latestItem.status === "done") continue;
        await uploadSingleQueueItem(latestItem);
      }
    };

    try {
      await Promise.all(
        Array.from(
          {
            length: Math.min(FILE_CONCURRENCY, Math.max(1, candidateIds.length)),
          },
          () => worker()
        )
      );
    } finally {
      setIsUploadingQueue(false);
      isUploadingRef.current = false;
    }

    if (!navigator.onLine) {
      setQueue((prev) =>
        prev.map((q) =>
          q.status === "uploading" || q.status === "queued"
            ? {
                ...q,
                status: "paused",
                error: "Offline — paused where it stopped.",
              }
            : q
        )
      );
      showToast("Offline — upload paused.");
      return;
    }

    const stillPausedOrError = queueRef.current.some(
      (q) => q.status === "paused" || q.status === "error"
    );
    if (!stillPausedOrError && candidateIds.length > 0) {
      showToast("Uploads completed!");
    }

    if (section === "my-drive") {
      await loadDrive(currentPrefix);
    }
  };

  const handlePauseSingleItem = (itemId: string) => {
    if (!pausedIdsRef.current.includes(itemId)) {
      pausedIdsRef.current.push(itemId);
    }
    abortXhrsFor(itemId);

    const target = queueRef.current.find((q) => q.id === itemId);
    const savedBytes =
      target && target.file.size >= MULTIPART_THRESHOLD
        ? Math.min(
            target.file.size,
            (target.completedParts?.length || 0) * PART_SIZE
          )
        : 0;
    const savedPct =
      target && target.file.size > 0
        ? Math.min(100, Math.round((savedBytes / target.file.size) * 100))
        : 0;

    setQueue((prev) =>
      prev.map((q) =>
        q.id === itemId
          ? {
              ...q,
              status: "paused",
              loadedBytes: q.file.size >= MULTIPART_THRESHOLD ? savedBytes : 0,
              progress: q.file.size >= MULTIPART_THRESHOLD ? savedPct : 0,
              error: "Paused — click Resume to continue.",
            }
          : q
      )
    );
    showToast("Item paused.");
  };

  const handleResumeSingleItem = async (itemId: string) => {
    pausedIdsRef.current = pausedIdsRef.current.filter((id) => id !== itemId);
    pauseAllRef.current = false;
    setQueue((prev) =>
      prev.map((q) =>
        q.id === itemId ? { ...q, status: "queued", error: undefined } : q
      )
    );
    await runQueueWorkers([itemId]);
  };

  const handleStartQueueUpload = async () => {
    await runQueueWorkers();
  };

  const handlePauseQueueUpload = () => {
    pauseAllRef.current = true;
    for (const item of queueRef.current) {
      if (item.status === "uploading" || item.status === "queued") {
        if (!pausedIdsRef.current.includes(item.id)) {
          pausedIdsRef.current.push(item.id);
        }
        abortXhrsFor(item.id);
      }
    }

    setQueue((prev) =>
      prev.map((q) => {
        if (q.status !== "uploading" && q.status !== "queued") return q;
        const savedBytes =
          q.file.size >= MULTIPART_THRESHOLD
            ? Math.min(
                q.file.size,
                (q.completedParts?.length || 0) * PART_SIZE
              )
            : 0;
        const savedPct =
          q.file.size > 0
            ? Math.min(100, Math.round((savedBytes / q.file.size) * 100))
            : 0;
        return {
          ...q,
          status: "paused",
          loadedBytes: q.file.size >= MULTIPART_THRESHOLD ? savedBytes : 0,
          progress: q.file.size >= MULTIPART_THRESHOLD ? savedPct : 0,
          error: "Paused — click Resume to continue.",
        };
      })
    );
    showToast("Upload paused.");
  };

  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false);
      pauseAllRef.current = true;
      for (const item of queueRef.current) {
        if (item.status === "uploading" || item.status === "queued") {
          abortXhrsFor(item.id);
        }
      }
      setQueue((prev) =>
        prev.map((q) =>
          q.status === "uploading" || q.status === "queued"
            ? {
                ...q,
                status: "paused",
                error: "Offline — paused where it stopped.",
              }
            : q
        )
      );
    };

    const handleOnline = () => {
      setIsOnline(true);
      const hasResumable = queueRef.current.some(
        (q) => q.status === "paused" || q.status === "queued"
      );
      if (hasResumable && !isUploadingRef.current) {
        pauseAllRef.current = false;
        showToast("Back online — resuming upload.");
        void runQueueWorkers();
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [currentPrefix, section]);

  const handleMoveToTrash = async (key: string) => {
    setOpenMenuKey(null);
    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "move-to-trash", key }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || "Byanze kwimura muri Trash.");
      showToast("Moved to Trash.");
      await loadDrive(currentPrefix);
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu kwimura muri Trash.");
    }
  };

  const handleBulkMoveToTrash = async () => {
    if (selectedKeys.length === 0) return;
    try {
      for (const key of selectedKeys) {
        const res = await fetch("/api/r2-drive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "move-to-trash", key }),
        });
        if (!res.ok) {
          const d = await safeParseJson(res);
          throw new Error(d.error || `Byanze kwimura ${key}`);
        }
      }
      showToast(`${selectedKeys.length} items moved to Trash.`);
      setSelectedKeys([]);
      await loadDrive(currentPrefix);
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu kwimura byinshi muri Trash.");
    }
  };

  const handleRestore = async (trashKey: string) => {
    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "restore-from-trash", trashKey }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || "Byanze gukora Restore.");
      showToast("Restored successfully.");
      await loadTrash();
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu gukora Restore.");
    }
  };

  const handleDeletePermanent = async (key: string) => {
    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "delete-permanent", key }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || "Byanze gusiba burundu.");
      showToast("Deleted permanently.");
      if (section === "trash") {
        await loadTrash();
      } else {
        await loadDrive(currentPrefix);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu gusiba burundu.");
    }
  };

  const handleRename = async (file: DriveFile) => {
    setOpenMenuKey(null);
    const nextName = window.prompt("New name:", file.name);
    if (!nextName || !nextName.trim() || nextName.trim() === file.name) return;

    try {
      const res = await fetch("/api/r2-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "rename",
          oldKey: file.key,
          newName: nextName.trim(),
        }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || "Byanze guhindura izina.");
      showToast("Renamed.");
      await loadDrive(currentPrefix);
    } catch (err: any) {
      setErrorBanner(err?.message || "Ikosa mu guhindura izina.");
    }
  };

  const handleCopyWatchUrl = async (keyOrUrl: string) => {
    setOpenMenuKey(null);
    if (!keyOrUrl) return;
    const watchUrl = buildFullWatchUrl(keyOrUrl);
    try {
      await navigator.clipboard.writeText(watchUrl);
      showToast("Watch link copied.");
    } catch {
      showToast("Could not copy link.");
    }
  };

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const totalLoadedBytes = useMemo(() => {
    return queue.reduce(
      (acc, q) =>
        acc +
        (q.status === "done"
          ? q.totalBytes
          : q.loadedBytes || Math.round((q.progress / 100) * q.totalBytes)),
      0
    );
  }, [queue]);

  const totalQueueBytes = useMemo(() => {
    return queue.reduce((acc, q) => acc + Math.max(1, q.totalBytes), 0);
  }, [queue]);

  const overallProgress = useMemo(() => {
    if (queue.length === 0 || totalQueueBytes <= 0) return 0;
    return Math.min(100, Math.round((totalLoadedBytes / totalQueueBytes) * 100));
  }, [queue.length, totalLoadedBytes, totalQueueBytes]);

  const filteredFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, searchQuery]);

  const filteredFiles = useMemo(() => {
    let base = files;
    if (section === "starred") {
      base = files.filter((f) => starredKeys.includes(f.key));
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((f) => f.name.toLowerCase().includes(q));
  }, [files, section, starredKeys, searchQuery]);

  const breadcrumbs = useMemo(() => {
    if (!currentPrefix) return [];
    const parts = currentPrefix.split("/").filter(Boolean);
    return parts.map((part, idx) => ({
      label: part,
      prefix: parts.slice(0, idx + 1).join("/"),
    }));
  }, [currentPrefix]);

  if (!authChecked) {
    return null;
  }

  const shellBg = darkMode
    ? "astro-shell bg-[#060813] text-slate-100"
    : "astro-shell astro-light bg-[#f5f7ff] text-slate-900";
  const panelBg = darkMode
    ? "bg-slate-900/85 border-slate-800/90 backdrop-blur-xl"
    : "bg-white/90 border-slate-200/90 backdrop-blur-xl";
  const subtleText = darkMode ? "text-slate-400" : "text-slate-500";

  return (
    <div className={`min-h-screen flex flex-col pb-16 md:pb-0 ${shellBg}`}>
      <header
        className={`sticky top-0 z-30 border-b px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2 ${panelBg}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 rounded-xl border border-indigo-500/20 hover:bg-indigo-500/10 transition cursor-pointer shrink-0"
            aria-label="Toggle folders menu"
          >
            <Menu className="w-4 h-4 text-indigo-500" />
          </button>

          <Link
            to="/r2-drive"
            onClick={() => {
              setSection("my-drive");
              setCurrentPrefix("");
            }}
            className="flex items-center gap-2 min-w-0"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-md shadow-indigo-600/25 shrink-0">
              <Cloud className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm sm:text-base tracking-tight truncate">
                  Gavana Films
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20">
                  <Sparkles className="w-2.5 h-2.5" />
                  Astro
                </span>
              </div>
            </div>
          </Link>
        </div>

        <div className="hidden md:block flex-1 max-w-md mx-3">
          <div className="relative">
            <Search
              className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${subtleText}`}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search R2 files & folders..."
              className="astro-input w-full pl-10 pr-4 py-2 rounded-2xl border text-xs sm:text-sm outline-none transition"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowUploadPanel(true)}
            className="astro-btn-primary inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Upload</span>
            {queue.some(
              (q) => q.status === "uploading" || q.status === "paused"
            ) && (
              <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px]">
                {overallProgress}%
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className={`p-2 rounded-xl border transition cursor-pointer ${
              darkMode
                ? "bg-slate-900 border-slate-800 hover:border-indigo-500"
                : "bg-white border-slate-200 hover:border-indigo-400"
            }`}
            title="Toggle theme"
            aria-label="Toggle theme"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-indigo-600" />
            )}
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition cursor-pointer"
            title="Logout"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      <div className={`md:hidden px-3 py-2 border-b ${panelBg}`}>
        <div className="relative">
          <Search
            className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${subtleText}`}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files or folders..."
            className="astro-input w-full pl-9 pr-3.5 py-2 rounded-xl border text-xs outline-none"
          />
        </div>
      </div>

      {!isOnline && (
        <div className="px-4 sm:px-6 py-2 bg-amber-500/15 border-b border-amber-500/30 text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Offline mode — uploads are paused safely and will resume automatically
            when connection returns.
          </span>
        </div>
      )}

      {toast && (
        <div className="px-4 sm:px-6 py-2 bg-emerald-500/15 border-b border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {toast}
        </div>
      )}
      {errorBanner && (
        <div className="px-4 sm:px-6 py-2.5 bg-rose-500/15 border-b border-rose-500/30 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-between gap-4">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner("")}
            className="underline cursor-pointer shrink-0"
          >
            Close
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 md:hidden bg-black/45 flex">
            <div
              className={`w-72 max-w-[82vw] h-full border-r p-4 flex flex-col justify-between space-y-4 overflow-y-auto ${panelBg}`}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold">Astro Folders</span>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSection("my-drive");
                    setCurrentPrefix("");
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                >
                  <Home className="w-4 h-4" />
                  <span>My Drive Root</span>
                </button>

                <div className="space-y-1">
                  {folders.map((f) => (
                    <button
                      key={f.prefix}
                      type="button"
                      onClick={() => {
                        setSection("my-drive");
                        setCurrentPrefix(f.prefix);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold truncate transition cursor-pointer ${
                        currentPrefix === f.prefix
                          ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30"
                          : "hover:bg-slate-100 dark:hover:bg-slate-800"
                      }`}
                    >
                      <Folder className="w-4 h-4 text-indigo-500 shrink-0" />
                      <span className="truncate">{f.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-600 text-white space-y-1.5">
                <p className="text-xs font-bold">R2 Bucket • files</p>
                <p className="text-[11px] opacity-90">
                  {formatBytes(bucketStorageBytes)} used • {bucketFilesCount} files
                </p>
              </div>
            </div>
            <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        <aside
          className={`hidden md:flex w-64 border-r p-3.5 flex-col justify-between shrink-0 ${panelBg}`}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setSection("my-drive");
                  setCurrentPrefix("");
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                  section === "my-drive" && currentPrefix === ""
                    ? "bg-indigo-600 text-white shadow-sm shadow-indigo-600/25"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                }`}
              >
                <Home className="w-4 h-4" />
                <span>My Drive</span>
              </button>

              {folders.length > 0 && section === "my-drive" && (
                <div className="pl-3 space-y-1 pt-1">
                  {folders.map((f) => (
                    <button
                      key={f.prefix}
                      type="button"
                      onClick={() => {
                        setSection("my-drive");
                        setCurrentPrefix(f.prefix);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-medium truncate transition cursor-pointer ${
                        currentPrefix === f.prefix
                          ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-bold"
                          : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      }`}
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
                      <span className="truncate">{f.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSection("starred")}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                  section === "starred"
                    ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                }`}
              >
                <Star className="w-4 h-4" />
                <span>Starred</span>
              </button>

              <button
                type="button"
                onClick={() => setSection("storage")}
                className={`w-full flex items-center justify-between px-3.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                  section === "storage"
                    ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                }`}
              >
                <span className="flex items-center gap-3">
                  <HardDrive className="w-4 h-4" />
                  <span>Storage</span>
                </span>
                <ChevronRight className="w-4 h-4 opacity-50" />
              </button>

              <button
                type="button"
                onClick={() => setSection("trash")}
                className={`w-full flex items-center justify-between px-3.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                  section === "trash"
                    ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Trash2 className="w-4 h-4" />
                  <span>Trash</span>
                </span>
                {trashedItems.length > 0 && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 font-bold">
                    {trashedItems.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-600 text-white space-y-2 shadow-lg shadow-indigo-600/20">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5" />
                Storage Used
              </span>
              <span className="opacity-90">R2 • files</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/25 overflow-hidden">
              <div className="h-full w-2/5 bg-white rounded-full" />
            </div>
            <p className="text-[11px] font-semibold">
              {formatBytes(bucketStorageBytes)} used • {bucketFilesCount} files
            </p>
          </div>
        </aside>

        <main className="flex-1 p-3.5 sm:p-6 overflow-y-auto space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1 text-xs mb-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setSection("my-drive");
                    setCurrentPrefix("");
                  }}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  My Drive
                </button>
                {breadcrumbs.map((b) => (
                  <span key={b.prefix} className="flex items-center gap-1">
                    <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                    <button
                      type="button"
                      onClick={() => {
                        setSection("my-drive");
                        setCurrentPrefix(b.prefix);
                      }}
                      className="font-semibold hover:underline cursor-pointer"
                    >
                      {b.label}
                    </button>
                  </span>
                ))}
              </div>

              <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                {section === "trash"
                  ? "Trash"
                  : section === "starred"
                  ? "Starred"
                  : section === "storage"
                  ? "Storage"
                  : currentPrefix
                  ? currentPrefix.replace(/\/+$/, "").split("/").pop()
                  : "My Drive"}
              </h1>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {selectedKeys.length > 0 && section !== "trash" && (
                <button
                  type="button"
                  onClick={handleBulkMoveToTrash}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Trash ({selectedKeys.length})</span>
                </button>
              )}

              {section !== "trash" && (
                <button
                  type="button"
                  onClick={() => {
                    setFolderError("");
                    setNewFolderName("New Folder");
                    setShowFolderModal(true);
                  }}
                  className="astro-btn-primary inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>+ Folder</span>
                </button>
              )}

              <div className={`inline-flex rounded-xl border p-1 ${panelBg}`}>
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    viewMode === "grid"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                      : "opacity-60"
                  }`}
                  aria-label="Grid view"
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    viewMode === "list"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                      : "opacity-60"
                  }`}
                  aria-label="List view"
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {section === "trash" ? (
            trashedItems.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center text-center space-y-2">
                <Trash2 className="w-11 h-11 text-slate-400" />
                <p className="text-sm font-semibold">Trash is empty</p>
              </div>
            ) : (
              <div className="space-y-2">
                {trashedItems.map((item) => (
                  <div
                    key={item.key}
                    className={`astro-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl ${panelBg}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{item.name}</p>
                      <p className={`text-[11px] truncate ${subtleText}`}>
                        Original: {item.originalKey} • {formatBytes(item.size)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRestore(item.key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePermanent(item.key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Forever</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : filteredFolders.length === 0 && filteredFiles.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-indigo-500/10 flex items-center justify-center">
                <Folder className="w-8 h-8 text-indigo-500" />
              </div>
              <p className="text-sm font-semibold">This folder is empty</p>
              <p className={`text-xs max-w-sm ${subtleText}`}>
                Tap <strong>+ Folder</strong> to create a folder or{" "}
                <strong>Upload</strong> to send files to R2.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {filteredFolders.length > 0 && section === "my-drive" && (
                <div
                  className={
                    viewMode === "grid"
                      ? "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5"
                      : "space-y-2"
                  }
                >
                  {filteredFolders.map((folder) => {
                    const menuId = `folder:${folder.prefix}`;
                    const isMenuOpen = openMenuKey === menuId;

                    return (
                      <div
                        key={folder.prefix}
                        className={`astro-card astro-card-hover group relative rounded-2xl p-3.5 sm:p-4 ${panelBg} ${
                          viewMode === "list"
                            ? "flex items-center justify-between gap-3"
                            : "flex flex-col items-center justify-center aspect-square"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuKey((prev) =>
                              prev === menuId ? null : menuId
                            );
                          }}
                          className={`p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
                            viewMode === "list"
                              ? "order-2 shrink-0"
                              : "absolute top-2 right-2"
                          }`}
                          title="Folder options"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {isMenuOpen && (
                          <div
                            className={`z-30 w-44 rounded-xl border shadow-xl py-1.5 text-xs ${panelBg} ${
                              viewMode === "list"
                                ? "absolute right-12 top-11"
                                : "absolute right-3 top-10"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuKey(null);
                                setCurrentPrefix(folder.prefix);
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-left font-medium"
                            >
                              <Folder className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Open Folder</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteFolderDialog(folder)}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer text-left font-semibold"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete Folder</span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuKey(null);
                            setCurrentPrefix(folder.prefix);
                          }}
                          className={`cursor-pointer ${
                            viewMode === "list"
                              ? "flex items-center gap-3 min-w-0 flex-1 text-left"
                              : "w-full h-full flex flex-col items-center justify-center"
                          }`}
                        >
                          <div
                            className={`rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center group-hover:scale-105 transition shrink-0 ${
                              viewMode === "list"
                                ? "w-10 h-10"
                                : "w-11 h-11 sm:w-12 sm:h-12 mb-2"
                            }`}
                          >
                            <Folder className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 text-center sm:text-left">
                            <p className="text-xs sm:text-sm font-semibold truncate max-w-full">
                              {folder.name}
                            </p>
                            <p className={`text-[11px] ${subtleText}`}>
                              Folder
                            </p>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {filteredFiles.length > 0 && (
                <div
                  className={
                    viewMode === "grid"
                      ? "grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5"
                      : "space-y-2"
                  }
                >
                  {filteredFiles.map((file) => {
                    const isSelected = selectedKeys.includes(file.key);
                    const isStarred = starredKeys.includes(file.key);
                    const watchPath = buildWatchPath(file.key);

                    return (
                      <div
                        key={file.key}
                        className={`astro-card astro-card-hover relative rounded-2xl p-3.5 ${panelBg} ${
                          isSelected
                            ? "border-indigo-500 ring-2 ring-indigo-500/20"
                            : ""
                        } ${
                          viewMode === "list"
                            ? "flex items-center justify-between gap-3"
                            : "flex flex-col justify-between gap-3"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => toggleSelectKey(file.key)}
                              className="text-slate-400 hover:text-indigo-500 cursor-pointer shrink-0"
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-indigo-500" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <Link
                              to={watchPath}
                              className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 hover:scale-105 transition"
                              title="Watch video"
                            >
                              {getFileIcon(file.name)}
                            </Link>
                            <Link to={watchPath} className="min-w-0 group">
                              <p
                                className="text-xs font-semibold truncate group-hover:text-indigo-500 transition"
                                title={file.name}
                              >
                                {file.name}
                              </p>
                              <p className={`text-[11px] ${subtleText}`}>
                                {formatBytes(file.size)}
                              </p>
                            </Link>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => toggleStar(file.key)}
                              className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Star
                                className={`w-4 h-4 ${
                                  isStarred
                                    ? "text-amber-400 fill-amber-400"
                                    : "text-slate-400"
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOpenMenuKey((prev) =>
                                  prev === file.key ? null : file.key
                                )
                              }
                              className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {openMenuKey === file.key && (
                          <div
                            className={`absolute right-3 top-11 z-20 w-44 rounded-xl border shadow-lg py-1.5 text-xs ${panelBg}`}
                          >
                            <Link
                              to={watchPath}
                              onClick={() => setOpenMenuKey(null)}
                              className="w-full px-3 py-2 flex items-center gap-2.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 font-semibold"
                            >
                              <PlayCircle className="w-3.5 h-3.5" />
                              <span>Watch</span>
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleRename(file)}
                              className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-left"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Rename</span>
                            </button>
                            <a
                              href={file.url}
                              download={file.name}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() => setOpenMenuKey(null)}
                              className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopyWatchUrl(file.key)}
                              className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-left"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Copy Watch Link</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveToTrash(file.key)}
                              className="w-full px-3 py-2 flex items-center gap-2.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer text-left font-medium"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className={`md:hidden fixed bottom-0 inset-x-0 z-30 border-t px-2 py-1.5 grid grid-cols-4 gap-1 ${panelBg}`}
      >
        <button
          type="button"
          onClick={() => {
            setSection("my-drive");
            setCurrentPrefix("");
          }}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer ${
            section === "my-drive"
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
              : subtleText
          }`}
        >
          <Home className="w-4 h-4 mb-0.5" />
          <span>Drive</span>
        </button>

        <button
          type="button"
          onClick={() => setSection("starred")}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer ${
            section === "starred"
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
              : subtleText
          }`}
        >
          <Star className="w-4 h-4 mb-0.5" />
          <span>Starred</span>
        </button>

        <button
          type="button"
          onClick={() => setSection("storage")}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer ${
            section === "storage"
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
              : subtleText
          }`}
        >
          <HardDrive className="w-4 h-4 mb-0.5" />
          <span>Storage</span>
        </button>

        <button
          type="button"
          onClick={() => setSection("trash")}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer ${
            section === "trash"
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
              : subtleText
          }`}
        >
          <Trash2 className="w-4 h-4 mb-0.5" />
          <span>Trash</span>
        </button>
      </nav>

      {folderToDelete && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div
            className={`w-full max-w-md rounded-2xl border p-6 space-y-4 shadow-2xl ${panelBg}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-600/15 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold">Delete Folder</h2>
                  <p className={`text-xs ${subtleText}`}>
                    Permanent action on Cloudflare R2
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingFolder}
                onClick={() => setFolderToDelete(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteFolderError && (
              <div className="text-xs text-rose-600 bg-rose-500/10 border border-rose-500/30 p-3 rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteFolderError}</span>
              </div>
            )}

            <div
              className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                darkMode
                  ? "bg-slate-950/70 border-slate-800"
                  : "bg-slate-50 border-slate-200"
              }`}
            >
              <p className="font-bold text-sm">{folderToDelete.name}</p>
              <p className={`${subtleText} break-all`}>
                Prefix: {folderToDelete.prefix}
              </p>
              <p className="text-rose-600 dark:text-rose-400 font-medium pt-1">
                This folder and all files or subfolders inside it will be
                permanently deleted.
              </p>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingFolder}
                onClick={() => setFolderToDelete(null)}
                className="px-4 py-2 rounded-xl border text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingFolder}
                onClick={handleConfirmDeleteFolder}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition cursor-pointer inline-flex items-center gap-1.5"
              >
                {deletingFolder && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>
                  {deletingFolder ? "Deleting Folder..." : "Delete Forever"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showUploadPanel && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end sm:justify-start">
          <div
            className={`w-full sm:max-w-md h-full border-r shadow-2xl p-4 sm:p-5 flex flex-col justify-between overflow-y-auto space-y-4 ${panelBg}`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Upload className="w-4 h-4 text-indigo-500" />
                  <h2 className="text-base font-bold">
                    Upload Center
                    {queue.length > 0 && (
                      <span className="ml-1.5 text-xs font-semibold text-slate-400">
                        ({queue.length} • 2 parallel)
                      </span>
                    )}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowUploadPanel(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1">
                <label className={`text-xs ${subtleText}`}>
                  Target Folder (R2)
                </label>
                <select
                  value={uploadTargetFolder}
                  onChange={(e) => setUploadTargetFolder(e.target.value)}
                  className="astro-input w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none"
                >
                  <option value="">My Drive (Root)</option>
                  {currentPrefix &&
                    !folders.some((f) => f.prefix === currentPrefix) && (
                      <option value={currentPrefix}>{currentPrefix}</option>
                    )}
                  {folders.map((f) => (
                    <option key={f.prefix} value={f.prefix}>
                      {f.prefix}
                    </option>
                  ))}
                </select>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  addFilesToQueue(Array.from(e.dataTransfer.files || []));
                }}
                className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 text-center space-y-2.5 transition ${
                  isDragging
                    ? "border-indigo-500 bg-indigo-500/10"
                    : "border-slate-300 dark:border-slate-700"
                }`}
              >
                <div className="w-10 h-10 mx-auto rounded-full bg-indigo-500/10 flex items-center justify-center">
                  <Upload className="w-5 h-5 text-indigo-500" />
                </div>
                <p className="text-xs font-medium">Drag files here or</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  onChange={(e) => {
                    addFilesToQueue(Array.from(e.target.files || []));
                    e.target.value = "";
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="astro-btn-primary px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Select Files
                </button>
              </div>

              {queue.length === 0 ? (
                <p className={`text-xs text-center py-4 ${subtleText}`}>
                  No files selected
                </p>
              ) : (
                <div className="space-y-2.5">
                  {queue.map((item) => {
                    const watchTargetKey = item.uploadKey || item.publicUrl || "";
                    const canPauseItem =
                      item.status === "uploading" || item.status === "queued";
                    const canResumeItem =
                      !isUploadingQueue &&
                      (item.status === "paused" || item.status === "error");

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                          darkMode
                            ? "bg-slate-950/70 border-slate-800"
                            : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold truncate">
                              {item.file.name}
                            </p>
                            <p className={`text-[11px] font-medium ${subtleText}`}>
                              {formatBytes(
                                item.status === "done"
                                  ? item.totalBytes
                                  : item.loadedBytes
                              )}{" "}
                              / {formatBytes(item.totalBytes)} • {item.progress}%
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {item.status === "uploading" && (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-bold">
                                Uploading
                              </span>
                            )}
                            {item.status === "paused" && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400 text-[10px] font-bold">
                                Paused
                              </span>
                            )}
                            {item.status === "done" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Done
                              </span>
                            )}
                            {item.status === "error" && (
                              <AlertCircle className="w-4 h-4 text-rose-600" />
                            )}

                            {canPauseItem && (
                              <button
                                type="button"
                                onClick={() => handlePauseSingleItem(item.id)}
                                className="p-1 rounded-lg border border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                                title="Pause this file"
                              >
                                <Pause className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {canResumeItem && (
                              <button
                                type="button"
                                onClick={() => handleResumeSingleItem(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold cursor-pointer"
                                title="Resume from saved point"
                              >
                                <Play className="w-3 h-3" />
                                <span>Resume</span>
                              </button>
                            )}

                            {item.status === "done" && watchTargetKey && (
                              <>
                                <Link
                                  to={buildWatchPath(watchTargetKey)}
                                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                                  title="Watch video"
                                >
                                  <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                                </Link>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyWatchUrl(watchTargetKey)
                                  }
                                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Copy Watch Link"
                                >
                                  <Copy className="w-3.5 h-3.5 text-indigo-500" />
                                </button>
                              </>
                            )}

                            {!isUploadingQueue && item.status !== "uploading" && (
                              <button
                                type="button"
                                onClick={() =>
                                  setQueue((prev) =>
                                    prev.filter((q) => q.id !== item.id)
                                  )
                                }
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-100 ${
                              item.status === "error"
                                ? "bg-rose-600"
                                : item.status === "done"
                                ? "bg-emerald-500"
                                : item.status === "paused"
                                ? "bg-amber-500"
                                : "bg-indigo-600"
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>

                        {item.error && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                            {item.error}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {queue.length > 0 && (
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>
                    {formatBytes(totalLoadedBytes)} /{" "}
                    {formatBytes(totalQueueBytes)}
                  </span>
                  <span>{overallProgress}%</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                {isUploadingQueue ? (
                  <button
                    type="button"
                    onClick={handlePauseQueueUpload}
                    className="py-2.5 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause All</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowUploadPanel(false)}
                    className="py-2.5 rounded-xl border text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    isUploadingQueue ||
                    !isOnline ||
                    !queue.some(
                      (q) =>
                        q.status === "queued" ||
                        q.status === "paused" ||
                        q.status === "error"
                    )
                  }
                  onClick={handleStartQueueUpload}
                  className="astro-btn-primary py-2.5 rounded-xl disabled:opacity-40 text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  {isUploadingQueue ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Uploading...</span>
                    </>
                  ) : queue.some((q) => q.status === "paused") ? (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>Resume All</span>
                    </>
                  ) : (
                    <span>Start Upload</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showFolderModal && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolderSubmit}
            className={`w-full max-w-md rounded-2xl border p-6 space-y-4 shadow-2xl ${panelBg}`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <FolderPlus className="w-4 h-4" />
                </div>
                <h2 className="text-base font-bold">Create New Folder</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowFolderModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {folderError && (
              <div className="text-xs text-rose-600 bg-rose-500/10 border border-rose-500/30 p-3 rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{folderError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Folder name</label>
              <input
                type="text"
                required
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="New Folder"
                className="astro-input w-full px-3.5 py-2.5 rounded-xl border text-sm font-medium outline-none transition"
              />
            </div>

            <label
              className={`flex items-center gap-2.5 text-xs font-medium p-3 rounded-xl border cursor-pointer transition ${
                darkMode
                  ? "bg-slate-950/70 border-slate-800 hover:border-slate-700"
                  : "bg-slate-50 border-slate-200 hover:border-slate-300"
              }`}
            >
              <input
                type="checkbox"
                checked={enterFolderAfterCreate}
                onChange={(e) => setEnterFolderAfterCreate(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Enter folder immediately and open upload</span>
            </label>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowFolderModal(false)}
                className="px-4 py-2 rounded-xl border text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingFolder}
                className="astro-btn-primary px-5 py-2 rounded-xl disabled:opacity-50 text-xs font-bold shadow-sm transition cursor-pointer inline-flex items-center gap-1.5"
              >
                {creatingFolder && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{creatingFolder ? "Creating..." : "Create"}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

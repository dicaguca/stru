const { useState, useEffect } = React;

window.Stru = window.Stru || {};
const Stru = window.Stru;

const {
    usePersistedState,
    normalizeTask,
    normalizeList,
    countSessionsInWorkSession,
    filterSessionsToWorkSession,
    filterBreaksToWorkSession,
    filterWorkEventsToWorkSession,
} = Stru.state;
const { Router, useRoute, go } = Stru.router;

const uid = () =>
    (crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let sharedCtx = null;

const getCtx = () => {
    if (!sharedCtx) {
        sharedCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    return sharedCtx;
};

const resumeCtx = () => {
    const ctx = getCtx();
    return ctx.state === "suspended" ? ctx.resume() : Promise.resolve();
};

// Custom clips for session start/end/warnings. Each is expected to include a
// few seconds of silence up front (covers Bluetooth/AirPods codec wake-up),
// so these play immediately with no synthesized wake-up tone or delay.
const SOUND_FILES = {
    start: "./sounds/session-start.mp3",
    end: "./sounds/session-end.mp3",
    warn10: "./sounds/session-10.mp3",
    warn5: "./sounds/session-5.mp3",
};

const soundCache = {};

const playSessionSound = (type) => {
    const src = SOUND_FILES[type];
    if (!src) return;
    try {
        let audio = soundCache[type];
        if (!audio) {
            audio = new Audio(src);
            soundCache[type] = audio;
        } else {
            audio.currentTime = 0;
        }
        audio.play().catch(() => {});
    } catch {
    }
};

const playBreakBeeps = (type) => {
    try {
        resumeCtx().then(() => {
            const ctx = getCtx();
            const freqs = type === "start"
                ? [349.23, 440.0, 523.25]
                : [659.25, 523.25];

            const gap = type === "start" ? 0.2 : 0.3;
            const dur = type === "start" ? 0.2 : 0.4;

            freqs.forEach((f, i) => {
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.connect(g);
                g.connect(ctx.destination);
                osc.frequency.value = f;
                osc.type = "sine";

                const t = ctx.currentTime + i * gap;
                g.gain.setValueAtTime(0, t);
                g.gain.linearRampToValueAtTime(0.2, t + 0.05);
                g.gain.linearRampToValueAtTime(0, t + dur);
                osc.start(t);
                osc.stop(t + dur);
            });
        });
    } catch {
    }
};

Stru.playBreakBeeps = playBreakBeeps;

const wakeDAC = () => {
    try {
        resumeCtx().then(() => {
            const ctx = getCtx();
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.connect(g);
            g.connect(ctx.destination);
            osc.frequency.value = 100;  // audible freq — passes through BT codecs (was 18kHz which BT filters out)
            osc.type = "sine";
            const t = ctx.currentTime;
            g.gain.setValueAtTime(0.01, t);  // very low gain — barely perceptible
            g.gain.linearRampToValueAtTime(0, t + 1.0);
            osc.start(t);
            osc.stop(t + 1.0);
        });
    } catch {
    }
};

const formatTime = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r.toString().padStart(2, "0")}`;
};

const loadArray = (key) => {
    try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const toDate = (x) => {
    if (!x) return null;
    if (x instanceof Date) return x;
    const d = new Date(x);
    return Number.isNaN(d.getTime()) ? null : d;
};

const secondsSince = (time) =>
    Math.max(0, Math.floor((Date.now() - new Date(time).getTime()) / 1000));

// History entries older than this many days are deleted automatically.
const HISTORY_RETENTION_DAYS = 60;

const pruneOldHistory = (entries) => {
    const arr = Array.isArray(entries) ? entries : [];
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - HISTORY_RETENTION_DAYS);
    // Entries without a readable date are kept, since their age is unknown.
    const kept = arr.filter((entry) => {
        const d = toDate(entry?.date) || toDate(entry?.startTime);
        return !d || d >= cutoff;
    });
    return kept.length === arr.length ? entries : kept;
};

const getDefaultList = () => normalizeList({
    id: Stru.constants.DEFAULT_LIST_ID,
    name: Stru.constants.DEFAULT_LIST_NAME,
});

const App = () => {
    const [tasks, setTasks] = usePersistedState("stru-tasks", []);
    const [lists, setLists] = usePersistedState("stru-lists", [getDefaultList()]);
    const [sessions, setSessions] = usePersistedState("stru-sessions", []);
    const [breaks, setBreaks] = usePersistedState("stru-breaks", []);
    const [workEvents, setWorkEvents] = usePersistedState("stru-workevents", []);
    const [history, setHistory] = usePersistedState("stru-history", []);

    // Runs when the app opens and whenever history changes (e.g. closing a day).
    useEffect(() => {
        setHistory(pruneOldHistory);
    }, [history]);

    const [sessionDuration, setSessionDuration] = useState(25);
    const [isIndefiniteSession, setIsIndefiniteSession] = useState(false);
    const [selectedTasks, setSelectedTasks] = useState([]);
    const [activeListId, setActiveListId] = useState(Stru.constants.DEFAULT_LIST_ID);
    const [activeModeId, setActiveModeId] = usePersistedState("stru-active-mode-id", Stru.constants.DEFAULT_MODE_ID);

    const [activeSession, setActiveSession] = usePersistedState("stru-active-session", null);
    const [timeRemaining, setTimeRemaining] = useState(0);
    // Counts up; only used while an indefinite session is running.
    const [sessionElapsedTime, setSessionElapsedTime] = useState(0);
    const [sessionEndQueued, setSessionEndQueued] = useState(false);

    const sessionTargetTimeRef = React.useRef(null);
    const breakTargetTimeRef = React.useRef(null);
    const breakStartTimeRef = React.useRef(null);
    const endSoundPlayedRef = React.useRef(false);

    // ── External sync (Stoa + Asana) ─────────────────────────────────────────
    // Track previous done-state of synced tasks so we can fire back-sync on flip.
    const prevSyncedDoneRef = React.useRef({});
    // Same for subtasks of synced tasks, keyed by `${taskId}:${subtaskId}`.
    const prevSyncedSubtaskDoneRef = React.useRef({});

    /**
     * Run a full sync cycle, then refresh React state from localStorage.
     * Returns the sync result ({ changed, added, error }).
     */
    const runSync = React.useCallback(async () => {
        if (!window.Stru?.sync) return { changed: false, added: 0 };
        const result = await window.Stru.sync.run();
        if (result.changed) {
            // sync.js already wrote to localStorage; pull the merged tasks into state.
            setTasks(loadArray("stru-tasks"));
        }
        return result;
    }, [setTasks]);

    // Sync runs only when the user starts a new day (see startWorkSession below)
    // and when they click "Sync Now" in Settings. No automatic background sync.

    // Completion back-sync: detect when a synced task flips done/undone and
    // push that change back to the source app (Stoa or Asana).
    useEffect(() => {
        if (!window.Stru?.sync) return;
        const synced = (tasks || []).filter((t) => t.sourceApp && t.sourceId);
        for (const task of synced) {
            // Subtask events go first so Stoa applies them before a task
            // completion that might spawn the next recurring instance.
            for (const subtask of task.subtasks || []) {
                const key = `${task.id}:${subtask.id}`;
                const currSubDone = !!(subtask.done || subtask.completed);
                const prevSubDone = prevSyncedSubtaskDoneRef.current[key];
                if (prevSubDone !== undefined && prevSubDone !== currSubDone) {
                    window.Stru.sync.onSubtaskCompleted?.(task, subtask.id, currSubDone);
                }
                prevSyncedSubtaskDoneRef.current[key] = currSubDone;
            }

            const currDone = !!(task.done || task.completed);
            const prevDone = prevSyncedDoneRef.current[task.id];
            if (prevDone !== undefined && prevDone !== currDone) {
                window.Stru.sync.onTaskCompleted(task, currDone);
            }
            prevSyncedDoneRef.current[task.id] = currDone;
        }
    }, [tasks]);

    useEffect(() => {
        window.Stru.timerRefs = {
            sessionTargetTimeRef,
            breakTargetTimeRef,
            breakStartTimeRef,
        };
    }, []);

    useEffect(() => {
        if (!activeSession) return;
        if (activeSession.isIndefinite) {
            setSessionElapsedTime(secondsSince(activeSession.startTime));
            go("/session");
            return;
        }
        const targetTime = new Date(activeSession.startTime).getTime() + activeSession.duration * 1000;
        if (targetTime <= Date.now()) {
            setActiveSession(null);
            return;
        }
        sessionTargetTimeRef.current = targetTime;
        setTimeRemaining(Math.max(0, Math.ceil((targetTime - Date.now()) / 1000)));
        go("/session");
    }, []);

    const [activeBreak, setActiveBreak] = useState(null);
    const [isBreakRunning, setIsBreakRunning] = useState(false);
    const [breakTimeRemaining, setBreakTimeRemaining] = useState(0);
    const [breakElapsedTime, setBreakElapsedTime] = useState(0);
    const [isIndefiniteBreak, setIsIndefiniteBreak] = useState(false);

    useEffect(() => {
        window.Stru.breakState = {
            isBreakRunning,
            setIsBreakRunning,
            breakTimeRemaining,
            setBreakTimeRemaining,
            breakElapsedTime,
            setBreakElapsedTime,
            isIndefiniteBreak,
            setIsIndefiniteBreak,
        };
    }, [
        isBreakRunning,
        breakTimeRemaining,
        breakElapsedTime,
        isIndefiniteBreak,
    ]);

    const [showAddTask, setShowAddTask] = useState(false);
    const [showListsManager, setShowListsManager] = useState(false);
    const [taskForSubtasks, setTaskForSubtasks] = useState(null);
    const [showSettings, setShowSettings] = useState(false);
    const [showStartDay, setShowStartDay] = useState(false);
    const [showEndDay, setShowEndDay] = useState(false);
    const [showBreakReminder, setShowBreakReminder] = useState(false);
    const [showLateSessionWarning, setShowLateSessionWarning] = useState(false);

    const route = useRoute();

    useEffect(() => {
        const modeIdForListName = (name) => {
            const n = (name || "").trim().toLowerCase();
            if (n === "cbf") return "cbf";
            if (n === "personal") return "personal";
            return Stru.constants.DEFAULT_MODE_ID;
        };

        let safeLists = (Array.isArray(lists) && lists.length > 0
            ? lists.map((list) => normalizeList(list))
            : [getDefaultList()]
        ).map((list) => (list.modeId ? list : { ...list, modeId: modeIdForListName(list.name) }));

        Stru.constants.MODES.forEach((mode) => {
            const hasVault = safeLists.some((list) => list.modeId === mode.id && list.isVault);
            if (!hasVault) {
                safeLists = [...safeLists, normalizeList({
                    id: uid(),
                    name: Stru.constants.VAULT_LIST_NAME,
                    modeId: mode.id,
                    isVault: true,
                })];
            }
        });

        const currentIds = new Set(safeLists.map((list) => list.id));
        const normalizedTasks = (Array.isArray(tasks) ? tasks : []).map((task) => {
            const normalized = normalizeTask(task);
            if (!currentIds.has(normalized.listId)) {
                normalized.listId = safeLists[0].id;
            }
            return normalized;
        });

        const listsChanged = JSON.stringify(safeLists) !== JSON.stringify(lists);
        const tasksChanged = JSON.stringify(normalizedTasks) !== JSON.stringify(tasks);

        if (listsChanged) setLists(safeLists);
        if (tasksChanged) setTasks(normalizedTasks);

        if (!Stru.constants.MODES.some((mode) => mode.id === activeModeId)) {
            setActiveModeId(Stru.constants.DEFAULT_MODE_ID);
        }

        const activeList = safeLists.find((list) => list.id === activeListId);
        if (!activeList || activeList.modeId !== activeModeId) {
            const fallback = safeLists.find((list) => list.modeId === activeModeId && !list.isVault)
                || safeLists.find((list) => list.modeId === activeModeId)
                || safeLists[0];
            if (fallback) setActiveListId(fallback.id);
        }
    }, [lists, tasks, activeListId, activeModeId, setLists, setTasks, setActiveModeId]);

    useEffect(() => {
        const taskIds = new Set(
            (tasks || [])
                .map((task) => normalizeTask(task))
                .filter((task) => !(task.done || task.completed))
                .map((task) => task.id)
        );
        setSelectedTasks((prev) => {
            const next = (Array.isArray(prev) ? prev : []).filter((id) => taskIds.has(id));
            return next.length === (Array.isArray(prev) ? prev.length : 0) ? prev : next;
        });
    }, [tasks]);

    const normalizedLists = (lists || []).map((list) => normalizeList(list));
    const normalizedTasks = (tasks || []).map((task) => normalizeTask(task));
    const workSessionSessions = filterSessionsToWorkSession(sessions, workEvents);
    const workSessionBreaks = filterBreaksToWorkSession(breaks, workEvents, sessions);
    const workSessionEvents = filterWorkEventsToWorkSession(workEvents, sessions);

    const listMap = Object.fromEntries(normalizedLists.map((list) => [list.id, list]));

    // Everything except history/reports is scoped to the active mode — the user
    // works in exactly one mode (Zen Habits / CBF / Personal) at a time.
    const modeLists = normalizedLists.filter((list) => list.modeId === activeModeId);
    const vaultList = modeLists.find((list) => list.isVault);
    const modeTasks = normalizedTasks.filter((task) => modeLists.some((list) => list.id === task.listId));
    const availableTasks = modeTasks.filter(
        (task) => task.listId !== vaultList?.id && !(task.done || task.completed)
    );

    const currentList = listMap[activeListId] || modeLists.find((list) => !list.isVault) || vaultList || getDefaultList();

    const switchMode = (modeId) => {
        setActiveModeId(modeId);
        const listsForMode = normalizedLists.filter((list) => list.modeId === modeId);
        const firstNonVault = listsForMode.find((list) => !list.isVault) || listsForMode[0];
        if (firstNonVault) setActiveListId(firstNonVault.id);
        setSelectedTasks([]);
    };

    useEffect(() => {
        if (!activeSession && !isBreakRunning) return;

        const id = setInterval(() => {
            if (activeSession?.isIndefinite) {
                // No target time, so no warnings and no automatic end.
                setSessionElapsedTime(secondsSince(activeSession.startTime));
            } else if (activeSession && sessionTargetTimeRef.current) {
                const remainingSec = Math.max(
                    0,
                    Math.ceil((sessionTargetTimeRef.current - Date.now()) / 1000)
                );
                setTimeRemaining(remainingSec);
                // Warnings fire 2s early so the clip's content lands on the actual mark.
                if (remainingSec === 602) playSessionSound("warn10");
                if (remainingSec === 302) playSessionSound("warn5");
                if (remainingSec === 2) {
                    playSessionSound("end");
                    endSoundPlayedRef.current = true;
                }
                if (remainingSec === 0 && activeSession) {
                    setSessionEndQueued(true);
                }
            }

            if (isBreakRunning) {
                if (isIndefiniteBreak && breakStartTimeRef.current) {
                    const elapsedSec = Math.max(
                        0,
                        Math.floor((Date.now() - breakStartTimeRef.current) / 1000)
                    );
                    setBreakElapsedTime(elapsedSec);
                }

                if (!isIndefiniteBreak && breakTargetTimeRef.current) {
                    const remainingSec = Math.max(
                        0,
                        Math.ceil((breakTargetTimeRef.current - Date.now()) / 1000)
                    );
                    if (remainingSec === 5) wakeDAC();
                    setBreakTimeRemaining(remainingSec);
                }
            }
        }, 1000);

        return () => clearInterval(id);
    }, [activeSession, isBreakRunning, isIndefiniteBreak]);

    useEffect(() => {
        if (!sessionEndQueued) return;
        if (!activeSession) {
            setSessionEndQueued(false);
            return;
        }

        const finish = () => {
            endSessionAndSave();
            setSessionEndQueued(false);
        };

        if (document.visibilityState === "hidden") {
            finish();
            return;
        }

        requestAnimationFrame(finish);
    }, [sessionEndQueued, activeSession]);

    useEffect(() => {
        if (!isBreakRunning || isIndefiniteBreak) return;
        if (breakTimeRemaining <= 0) endBreakAndSave();
    }, [isBreakRunning, isIndefiniteBreak, breakTimeRemaining]);

    useEffect(() => {
        if (route === "/session" && activeSession) {
            document.title = `🟡 ${formatTime(activeSession.isIndefinite ? sessionElapsedTime : timeRemaining)} | Work`;
            return;
        }

        if (route === "/break" && isBreakRunning) {
            const t = isIndefiniteBreak ? formatTime(breakElapsedTime) : formatTime(breakTimeRemaining);
            document.title = `🟢 ${t} | Break`;
            return;
        }

        if (route === "/session-summary") {
            document.title = "🔴 Session Ended";
            return;
        }

        if (route === "/break-summary") {
            document.title = "☕ Break Ended";
            return;
        }

        document.title = "Stru";
    }, [
        route,
        activeSession,
        timeRemaining,
        sessionElapsedTime,
        isBreakRunning,
        breakTimeRemaining,
        breakElapsedTime,
        isIndefiniteBreak,
    ]);

    const addList = (name) => {
        const nextList = normalizeList({ id: uid(), name, modeId: activeModeId });
        setLists((prev) => [...(prev || []), nextList]);
        setActiveListId(nextList.id);
    };

    const renameList = (listId, name) => {
        const trimmed = (name || "").trim();
        if (!trimmed) return;
        setLists((prev) =>
            (prev || []).map((list) =>
                list.id === listId
                    ? normalizeList({ ...list, name: trimmed })
                    : list
            )
        );
    };

    const deleteList = (listId) => {
        if (!listId || listId === Stru.constants.DEFAULT_LIST_ID) return;

        const target = normalizedLists.find((list) => list.id === listId);
        if (!target || target.isVault) return;

        // Reassign orphaned tasks to that list's own mode's Vault, not the
        // global default list — otherwise deleting a list would silently move
        // its tasks into whatever mode owns the default list.
        const vaultForMode = normalizedLists.find((list) => list.modeId === target.modeId && list.isVault);
        const fallbackListId = vaultForMode?.id || Stru.constants.DEFAULT_LIST_ID;

        setTasks((prev) =>
            (prev || []).map((task) => {
                const normalized = normalizeTask(task);
                if (normalized.listId !== listId) return normalized;
                return normalizeTask({
                    ...normalized,
                    listId: fallbackListId,
                    updatedAt: Date.now(),
                });
            })
        );

        setLists((prev) => (prev || []).filter((list) => list.id !== listId));
        if (activeListId === listId) {
            setActiveListId(fallbackListId);
        }
    };

    const addTask = (task) => {
        const nextTask = normalizeTask({
            ...task,
            id: uid(),
            listId: task?.listId || currentList.id,
            done: false,
            completed: false,
        });
        setTasks((prev) => [...(prev || []), nextTask]);
        return nextTask;
    };

    const updateTask = (id, updates) => {
        setTasks((prev) =>
            (prev || []).map((task) => {
                if (task.id !== id) return task;
                return normalizeTask({
                    ...task,
                    ...updates,
                    subtasks: updates?.subtasks !== undefined ? updates.subtasks : task.subtasks,
                    updatedAt: Date.now(),
                });
            })
        );
    };

    const createSubtasks = (lines) => (
        (lines || [])
            .map((text) => (text || "").trim())
            .filter(Boolean)
            .map((text) => ({ id: uid(), text, done: false, completed: false }))
    );

    const appendSubtasksToTask = (taskId, subtasks) => {
        const nextSubtasks = (subtasks || []).filter((subtask) => subtask?.text);
        if (nextSubtasks.length === 0) return;

        setTasks((prev) =>
            (prev || []).map((task) => {
                if (task.id !== taskId) return task;
                const existing = Array.isArray(task.subtasks) ? task.subtasks : [];
                return normalizeTask({
                    ...task,
                    subtasks: [...existing, ...nextSubtasks],
                    updatedAt: Date.now(),
                });
            })
        );
    };

    const addSubtasks = (taskId, lines) => {
        const subtasks = createSubtasks(lines);
        appendSubtasksToTask(taskId, subtasks);
        return subtasks;
    };

    const deleteSubtask = (taskId, subtaskId) => {
        setTasks((prev) =>
            (prev || []).map((task) => {
                if (task.id !== taskId) return task;
                return normalizeTask({
                    ...task,
                    subtasks: (task.subtasks || []).filter((s) => s.id !== subtaskId),
                    updatedAt: Date.now(),
                });
            })
        );
    };

    const updateSubtask = (taskId, subtaskId, updates) => {
        setTasks((prev) =>
            (prev || []).map((task) => {
                if (task.id !== taskId) return task;
                const nextSubtasks = (task.subtasks || []).map((subtask) =>
                    subtask.id === subtaskId
                        ? (() => {
                            const nextDone = updates?.done !== undefined
                                ? !!updates.done
                                : !!(updates?.completed !== undefined ? updates.completed : (subtask.done || subtask.completed));
                            return {
                                ...subtask,
                                ...updates,
                                done: nextDone,
                                completed: nextDone,
                            };
                        })()
                        : subtask
                );
                return normalizeTask({
                    ...task,
                    subtasks: nextSubtasks,
                    updatedAt: Date.now(),
                });
            })
        );
    };

    const deleteTask = (id) => {
        setTasks((prev) => (prev || []).filter((task) => task.id !== id));
        setSelectedTasks((prev) => (prev || []).filter((taskId) => taskId !== id));
        if (taskForSubtasks?.id === id) setTaskForSubtasks(null);
    };

    const duplicateTask = (id) => {
        const original = normalizedTasks.find((task) => task.id === id);
        if (!original) return;

        // Fresh copy: same text/priority/list/subtasks, but not tied to the
        // original's sync source and not already marked done.
        const duplicate = normalizeTask({
            ...original,
            id: uid(),
            sourceApp: undefined,
            sourceId: undefined,
            done: false,
            completed: false,
            subtasks: (original.subtasks || []).map((subtask) => ({
                ...subtask,
                id: uid(),
                done: false,
                completed: false,
            })),
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });

        setTasks((prev) => [...(prev || []), duplicate]);
    };

    const getSubtaskStats = (task) => {
        const subtasks = Array.isArray(task?.subtasks) ? task.subtasks : [];
        const completed = subtasks.filter((subtask) => subtask.done || subtask.completed).length;
        return { total: subtasks.length, completed };
    };

    const refreshBreaksFromStorage = () => {
        try {
            const raw = localStorage.getItem("stru-breaks");
            const parsed = raw ? JSON.parse(raw) : [];
            if (Array.isArray(parsed)) setBreaks(parsed);
        } catch {
        }
    };

    const startWorkSession = () => {
        setTasks([]);
        setSessions([]);
        setBreaks([]);
        setWorkEvents([]);
        setSelectedTasks([]);

        localStorage.setItem("stru-tasks", JSON.stringify([]));
        localStorage.setItem("stru-sessions", JSON.stringify([]));
        localStorage.setItem("stru-breaks", JSON.stringify([]));
        localStorage.setItem("stru-workevents", JSON.stringify([]));

        const ev = {
            id: uid(),
            type: "start",
            time: new Date(),
            text: "Workday Started",
        };

        setWorkEvents([ev]);

        // Import today's tasks from Stoa + Asana right after the slate is cleared.
        // runSync reads stru-tasks from localStorage (now empty) and writes back
        // the merged result, then we pull it into React state.
        runSync();
    };

    const endWorkSession = () => {
        const freshTasks = loadArray("stru-tasks");
        const freshSessions = loadArray("stru-sessions");
        const freshBreaks = loadArray("stru-breaks");
        const freshWorkEvents = loadArray("stru-workevents");

        const now = new Date();

        const normSessions = (freshSessions || [])
            .map((s) => {
                const st = toDate(s.startTime ?? s.start ?? s.startedAt ?? s.started_at);
                const et = toDate(s.endTime ?? s.end ?? s.endedAt ?? s.ended_at);
                return { ...s, startTime: st, endTime: et };
            })
            .filter((s) => s.startTime);

        const normBreaks = (freshBreaks || [])
            .map((b) => {
                const st = toDate(b.startTime ?? b.start ?? b.startedAt ?? b.started_at);
                const et = toDate(b.endTime ?? b.end ?? b.endedAt ?? b.ended_at);
                return { ...b, startTime: st, endTime: et };
            })
            .filter((b) => b.startTime);

        const totalTasks = (freshTasks || []).length;
        const totalCompleted = (freshTasks || []).filter((t) => !!(t?.done || t?.completed)).length;
        const completionRate = totalTasks > 0 ? Math.round((totalCompleted / totalTasks) * 100) : 0;

        const startEvent = [...(freshWorkEvents || [])]
            .reverse()
            .find((e) => e?.type === "start" && toDate(e.time));

        const workSessionStart =
            toDate(startEvent?.time) ||
            normSessions.map((s) => s.startTime).sort((a, b) => a - b)[0] ||
            now;

        const workSessionSessions = normSessions.filter((s) => s.startTime >= workSessionStart && s.startTime <= now);
        const workSessionBreaks = normBreaks.filter((b) => b.startTime >= workSessionStart && b.startTime <= now);

        const workDuration = workSessionSessions.reduce((acc, s) => acc + (Number(s.actualDuration) || 0), 0);
        const breakDuration = workSessionBreaks.reduce((acc, b) => acc + (Number(b.actualDuration) || 0), 0);

        const endEv = {
            id: uid(),
            type: "end",
            time: now,
            text: "Workday Ended",
        };

        const updatedWorkEvents = [...(freshWorkEvents || []), endEv].map((e) => ({
            ...e,
            time: e?.time ? e.time : e?.timestamp ? new Date(e.timestamp) : e?.time,
        }));

        setWorkEvents(updatedWorkEvents);

        const summary = {
            id: uid(),
            date: workSessionStart,
            startTime: workSessionStart,
            endTime: now,
            sessionCount: workSessionSessions.length,
            breakCount: workSessionBreaks.length,
            workDuration,
            taskCount: totalTasks,
            completedCount: totalCompleted,
            completionRate,
            breakDuration,
        };

        setHistory((prev) => [...(prev || []), summary]);
    };

    const deleteHistoryEntries = (ids) => {
        const doomed = new Set((ids || []).filter(Boolean));
        if (doomed.size === 0) return;
        setHistory((prev) => (prev || []).filter((entry) => !doomed.has(entry?.id)));
    };

    const resetDay = (clearType) => {
        if (clearType === "tasks") {
            localStorage.setItem("stru-tasks", JSON.stringify([]));
        } else if (clearType === "everything") {
            [
                "stru-tasks",
                "stru-sessions",
                "stru-breaks",
                "stru-workevents",
                "stru-history",
                "stru-lists",
            ].forEach((key) => localStorage.removeItem(key));
        }
        window.location.reload();
    };

    const exportData = () => {
        const data = {};
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            data[k] = localStorage.getItem(k);
        }

        const blob = new Blob([JSON.stringify({ exportedAt: Date.now(), storage: data }, null, 2)], {
            type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `stru-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    };

    const importData = async (file) => {
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            const storage = parsed?.storage;
            if (!storage || typeof storage !== "object") return;

            Object.keys(storage).forEach((k) => {
                const v = storage[k];
                if (v === null || v === undefined) localStorage.removeItem(k);
                else localStorage.setItem(k, v);
            });

            window.location.reload();
        } catch {
        }
    };

    const openStartSession = () => {
        const now = new Date();
        if (now.getHours() > 22 || (now.getHours() === 22 && now.getMinutes() >= 30)) {
            setShowLateSessionWarning(true);
            return;
        }
        startSession();
    };

    const startSession = () => {
        const mins = isIndefiniteSession ? 0 : Number(sessionDuration) || 0;
        if (!isIndefiniteSession && mins <= 0) return;

        const picked = availableTasks.filter((task) => selectedTasks.includes(task.id));
        const sessionTasks = picked.map((task) => ({
            id: task.id,
            text: task.text,
            priority: task.priority || "",
            listId: task.listId,
            listName: listMap[task.listId]?.name || "",
            subtasks: (task.subtasks || []).map((subtask) => ({
                id: subtask.id,
                text: subtask.text,
                done: !!(subtask.done || subtask.completed),
                completed: !!(subtask.done || subtask.completed),
            })),
        }));

        const s = {
            id: uid(),
            duration: mins * 60,
            isIndefinite: isIndefiniteSession,
            startTime: new Date(),
            modeId: activeModeId,
            tasks: sessionTasks,
            completedTasks: [],
        };

        setActiveSession(s);
        setTimeRemaining(mins * 60);
        setSessionElapsedTime(0);
        sessionTargetTimeRef.current = isIndefiniteSession ? null : Date.now() + mins * 60 * 1000;
        endSoundPlayedRef.current = false;
        playSessionSound("start");
        go("/session");
    };

    const endSessionAndSave = () => {
        if (!activeSession) return;

        const now = new Date();
        const start = new Date(activeSession.startTime);
        const scheduledEnd = new Date(start.getTime() + activeSession.duration * 1000);
        const end = !activeSession.isIndefinite && now > scheduledEnd ? scheduledEnd : now;
        const actualDuration = Math.max(1, Math.round((end - start) / 60000));

        const finished = {
            ...activeSession,
            endTime: end,
            actualDuration,
        };
        const sessionTaskMap = new Map(
            (finished.tasks || []).map((task) => [task.id, task])
        );
        const completedTaskIds = new Set(
            (finished.completedTasks || []).map((task) => task?.id).filter(Boolean)
        );

        setSessions((prev) => [...(prev || []), finished]);
        setTasks((prev) =>
            (prev || []).map((task) => {
                const sessionTask = sessionTaskMap.get(task.id);
                const completed = completedTaskIds.has(task.id);

                if (!sessionTask) {
                    return completed ? normalizeTask({ ...task, done: true, completed: true }) : task;
                }

                return normalizeTask({
                    ...task,
                    subtasks: Array.isArray(sessionTask.subtasks) ? sessionTask.subtasks : task.subtasks,
                    done: completed ? true : task.done,
                    completed: completed ? true : task.completed,
                    updatedAt: Date.now(),
                });
            })
        );
        setActiveSession(null);
        sessionTargetTimeRef.current = null;
        // Normally already played 3s before the natural end (see tick effect);
        // this is the fallback for manual/early stops or a missed tick.
        if (!endSoundPlayedRef.current) playSessionSound("end");
        endSoundPlayedRef.current = false;
        go("/session-summary");
        setShowBreakReminder(true);
    };

    const startBreakFromUI = ({ label, isIndefinite, durationMin }) => {
        const startMs = Date.now();
        const safeLabel = (label || "").trim() || "Break";

        const brk = {
            id: uid(),
            startTime: new Date(startMs),
            label: safeLabel,
            duration: isIndefinite ? 0 : Math.max(1, Number(durationMin) || 5),
            isIndefinite: !!isIndefinite,
        };

        setActiveBreak(brk);
        setIsBreakRunning(true);
        setIsIndefiniteBreak(!!isIndefinite);
        breakStartTimeRef.current = startMs;

        if (isIndefinite) {
            breakTargetTimeRef.current = null;
            setBreakElapsedTime(0);
            setBreakTimeRemaining(0);
        } else {
            const durSec = Math.max(1, brk.duration) * 60;
            breakTargetTimeRef.current = startMs + durSec * 1000;
            setBreakTimeRemaining(durSec);
            setBreakElapsedTime(0);
        }

        wakeDAC();
        setTimeout(() => Stru.playBreakBeeps("start"), 1200);
    };

    const extendBreakInApp = (mins) => {
        const m = Number(mins) || 0;
        if (m <= 0 || !isBreakRunning || isIndefiniteBreak) return;

        setActiveBreak((prev) =>
            prev ? { ...prev, duration: (Number(prev.duration) || 0) + m } : prev
        );

        if (breakTargetTimeRef.current) breakTargetTimeRef.current += m * 60 * 1000;
        setBreakTimeRemaining((prev) => prev + m * 60);
    };

    const endBreakAndSave = () => {
        if (!activeBreak || !breakStartTimeRef.current) {
            setIsBreakRunning(false);
            setIsIndefiniteBreak(false);
            setBreakTimeRemaining(0);
            setBreakElapsedTime(0);
            breakStartTimeRef.current = null;
            breakTargetTimeRef.current = null;
            setActiveBreak(null);
            go("/home");
            return;
        }

        const endMs = Date.now();
        const durMin = Math.max(1, Math.round((endMs - breakStartTimeRef.current) / 60000));

        const finished = {
            ...activeBreak,
            endTime: new Date(endMs),
            actualDuration: durMin,
        };

        setBreaks((prev) => [...(prev || []), finished]);
        setIsBreakRunning(false);
        setBreakTimeRemaining(0);
        setBreakElapsedTime(0);
        setIsIndefiniteBreak(false);
        breakStartTimeRef.current = null;
        breakTargetTimeRef.current = null;
        setActiveBreak(null);

        wakeDAC();
        setTimeout(() => Stru.playBreakBeeps("end"), 1200);
        go("/break-summary");
    };

    const renderScreen = () => {
        if (route === "/session") {
            if (!activeSession) return null;

            return (
                <Stru.Screens.SessionScreen
                    session={activeSession}
                    modeId={activeSession?.modeId || activeModeId}
                    lists={normalizedLists}
                    timeRemainingSec={timeRemaining}
                    elapsedSec={sessionElapsedTime}
                    onComplete={endSessionAndSave}
                    onUpdate={updateTask}
                    onExtend={(mins) => {
                        const m = Number(mins) || 0;
                        if (m <= 0) return;

                        const addSec = m * 60;
                        if (sessionTargetTimeRef.current) sessionTargetTimeRef.current += addSec * 1000;
                        setActiveSession((prev) =>
                            prev ? { ...prev, duration: (Number(prev.duration) || 0) + addSec } : prev
                        );
                    }}
                    onCreateTask={addTask}
                    defaultListId={currentList.id}
                    onAddSubtasksToTask={addSubtasks}
                    onDeleteSubtask={deleteSubtask}
                />
            );
        }

        switch (route) {
            case "/master-list":
                return (
                    <Stru.Screens.MasterListScreen
                        tasks={modeTasks}
                        lists={modeLists}
                        activeListId={currentList.id}
                        setActiveListId={setActiveListId}
                        selectedTaskIds={selectedTasks}
                        modes={Stru.constants.MODES}
                        activeModeId={activeModeId}
                        onSwitchMode={switchMode}
                        onAdd={() => setShowAddTask(true)}
                        onOpenListsManager={() => setShowListsManager(true)}
                        onOpenSubtasks={(task) => setTaskForSubtasks(task)}
                        onUpdate={updateTask}
                        onUpdateSubtask={updateSubtask}
                        onDeleteSubtask={deleteSubtask}
                        onDelete={deleteTask}
                        onDuplicate={duplicateTask}
                        getSubtaskStats={getSubtaskStats}
                    />
                );

            case "/plan-session":
                return (
                    <Stru.Screens.PlanSessionScreen
                        onBack={() => go("/home")}
                        startSession={openStartSession}
                        sessionDuration={sessionDuration}
                        setSessionDuration={setSessionDuration}
                        isIndefinite={isIndefiniteSession}
                        setIsIndefinite={setIsIndefiniteSession}
                        selectedTasks={selectedTasks}
                        setSelectedTasks={setSelectedTasks}
                        availableTasks={availableTasks}
                        lists={modeLists.filter((list) => !list.isVault)}
                        activeListId={currentList.id}
                        setActiveListId={setActiveListId}
                        onOpenAddTask={() => setShowAddTask(true)}
                        onOpenSubtasks={(task) => setTaskForSubtasks(task)}
                        onDeleteTask={deleteTask}
                        onUpdate={updateTask}
                        getSubtaskStats={getSubtaskStats}
                    />
                );

            case "/session-summary":
                return <Stru.Screens.SessionSummaryScreen sessions={sessions} />;

            case "/break":
                return (
                    <Stru.Screens.BreakScreen
                        isBreakRunning={isBreakRunning}
                        breakTimeRemaining={breakTimeRemaining}
                        breakElapsedTime={breakElapsedTime}
                        isIndefiniteBreak={isIndefiniteBreak}
                        activeBreak={activeBreak}
                        onStartBreak={startBreakFromUI}
                        onExtendBreak={extendBreakInApp}
                        onEndBreak={endBreakAndSave}
                    />
                );

            case "/break-summary":
                return <Stru.Screens.BreakSummaryScreen breaks={breaks} />;

            case "/session-log":
                return <Stru.Screens.SessionLogScreen sessions={workSessionSessions} breaks={workSessionBreaks} workEvents={workSessionEvents} />;

            case "/work-session-report":
                return <Stru.Screens.WorkSessionReportScreen />;

            case "/history":
                return (
                    <Stru.Screens.HistoryScreen
                        history={history}
                        onDeleteHistory={deleteHistoryEntries}
                    />
                );

            case "/home":
            default:
                return (
                    <Stru.Screens.HomeScreen
                        tasks={modeTasks}
                        allTasks={normalizedTasks}
                        lists={normalizedLists}
                        modes={Stru.constants.MODES}
                        activeModeId={activeModeId}
                        onSwitchMode={switchMode}
                        workSessionCount={countSessionsInWorkSession(sessions, workEvents)}
                        sessions={sessions}
                        workEvents={workEvents}
                        activeSession={activeSession}
                        onOpenSettings={() => setShowSettings(true)}
                        onStartDay={() => setShowStartDay(true)}
                        onEndDay={() => setShowEndDay(true)}
                    />
                );
        }
    };

    window.Stru.refreshBreaksFromStorage = refreshBreaksFromStorage;

    return (
        <>
            <Router />
            {renderScreen()}

            <Stru.Modals.AddTaskModal
                isOpen={showAddTask}
                onClose={() => setShowAddTask(false)}
                onAdd={addTask}
                listName={currentList.name}
            />

            <Stru.Modals.ListsManagerModal
                isOpen={showListsManager}
                onClose={() => setShowListsManager(false)}
                lists={modeLists}
                defaultListId={Stru.constants.DEFAULT_LIST_ID}
                onCreate={addList}
                onRename={renameList}
                onDelete={deleteList}
            />

            <Stru.Modals.AddSubtasksModal
                isOpen={!!taskForSubtasks}
                onClose={() => setTaskForSubtasks(null)}
                task={taskForSubtasks}
                onAdd={(lines) => {
                    if (!taskForSubtasks) return;
                    addSubtasks(taskForSubtasks.id, lines);
                    setTaskForSubtasks(null);
                }}
            />

            <Stru.Modals.SettingsModal
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
                onResetDay={resetDay}
                onExport={exportData}
                onImport={importData}
                onSync={runSync}
            />

            <Stru.Modals.StartDayModal
                isOpen={showStartDay}
                onStart={() => {
                    startWorkSession();
                    setShowStartDay(false);
                }}
            />

            <Stru.Modals.EndDayModal
                isOpen={showEndDay}
                onEnd={() => {
                    endWorkSession();
                    setShowEndDay(false);
                    go("/work-session-report");
                }}
            />

            <Stru.Modals.BreakReminderModal
                isOpen={showBreakReminder}
                onSkip={() => setShowBreakReminder(false)}
                onTakeBreak={() => {
                    setShowBreakReminder(false);
                    go("/break");
                }}
            />

            <Stru.Modals.BreakSwitchModal
                isOpen={showLateSessionWarning}
                onClose={() => setShowLateSessionWarning(false)}
                onConfirm={() => {
                    setShowLateSessionWarning(false);
                    startSession();
                }}
                onEndDay={() => {
                    endWorkSession();
                    setShowLateSessionWarning(false);
                    go("/work-session-report");
                }}
            />
        </>
    );
};

ReactDOM.createRoot(document.getElementById("root")).render(<App />);

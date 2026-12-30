(() => {
    window.Stru = window.Stru || {};
    const Stru = window.Stru;
    const { Icons } = Stru;
    const { useState, useEffect, useRef } = React;

    const formatTime = (sec) => {
        const s = Math.max(0, Math.floor(sec));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${m}:${r.toString().padStart(2, "0")}`;
    };

    const PRIORITY_UI = {
        urgent: { dot: "bg-[#c8402c]", label: "Urgent" },
        meetings: { dot: "bg-[#6d73bd]", label: "Meetings" },
        top: { dot: "bg-rose-400", label: "Top" },
        high: { dot: "bg-orange-400", label: "High" },
        normal: { dot: "bg-yellow-400", label: "Normal" },
        low: { dot: "bg-stone-400", label: "Low" },
        optional: { dot: "bg-green-400", label: "Optional" },
    };

    const PRIORITY_STYLES = {
        urgent: { bg: "bg-[#fbe9e6]", border: "border-[#c8402c]" },
        meetings: { bg: "bg-[#eef0fa]", border: "border-[#979cd4]" },
        top: { bg: "bg-rose-50", border: "border-rose-300" },
        high: { bg: "bg-orange-50", border: "border-orange-300" },
        normal: { bg: "bg-yellow-50", border: "border-yellow-300" },
        low: { bg: "bg-stone-50", border: "border-stone-200" },
        optional: { bg: "bg-green-50", border: "border-green-300" },
    };

    const PRIORITY_ORDER = ["urgent", "meetings", "top", "high", "normal", "low", "optional"];
    const normalizePriority = (p) => p || "normal";

    const PrioritySelector = ({ currentPriority, onSelect }) => {
        const [isOpen, setIsOpen] = useState(false);
        const ref = useRef(null);

        useEffect(() => {
            const handleClickOutside = (e) => {
                if (ref.current && !ref.current.contains(e.target)) setIsOpen(false);
            };
            if (isOpen) document.addEventListener("mousedown", handleClickOutside);
            return () => document.removeEventListener("mousedown", handleClickOutside);
        }, [isOpen]);

        const pri = normalizePriority(currentPriority);

        return (
            <div className="relative" ref={ref}>
                <button
                    onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
                    className={`${PRIORITY_UI[pri].dot} block w-4 h-4 rounded-full flex-shrink-0 hover:ring-2 hover:ring-offset-2 hover:ring-stone-300 transition-all`}
                    title={PRIORITY_UI[pri].label}
                />
                {isOpen && (
                    <div className="absolute z-50 mt-2 bg-white rounded-xl shadow-lg border-2 border-stone-200 p-2 min-w-[160px]">
                        {PRIORITY_ORDER.map((p) => (
                            <button
                                key={p}
                                onClick={(e) => { e.stopPropagation(); onSelect(p); setIsOpen(false); }}
                                className="w-full flex items-center space-x-3 px-3 py-2 rounded-lg hover:bg-stone-50 text-left"
                            >
                                <div className={`${PRIORITY_UI[p].dot} w-4 h-4 rounded-full`} />
                                <span className="text-base font-medium text-stone-700">{PRIORITY_UI[p].label}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    // Scoped to the session's own mode (not whatever mode happens to be active
    // right now) — this is the actual "session locks to one mode" enforcement,
    // since a user could otherwise switch modes elsewhere while this session
    // (from a different mode) is still running.
    const loadAvailableTasksForSession = (excludeIds = [], modeId, lists = []) => {
        try {
            const rawTasks = localStorage.getItem("stru-tasks");
            const taskArr = rawTasks ? JSON.parse(rawTasks) : [];
            const tasks = Array.isArray(taskArr) ? taskArr : [];
            const modeListIds = new Set(
                (lists || [])
                    .filter((list) => list.modeId === modeId && !list.isVault)
                    .map((list) => list.id)
            );
            const listMap = Object.fromEntries((lists || []).map((list) => [list.id, list.name]));
            return tasks
                .filter((t) => !(t?.done || t?.completed) && !excludeIds.includes(t?.id) && modeListIds.has(t?.listId))
                .map((task) => ({
                    ...task,
                    listName: listMap[task?.listId] || "",
                }));
        } catch {
            return [];
        }
    };

    const SessionAddTaskModal = ({ isOpen, onClose, tasks, lists, defaultListId, onAdd, onCreate }) => {
        const [text, setText] = useState("");
        const [priority, setPriority] = useState("normal");
        const [listId, setListId] = useState("");

        useEffect(() => {
            if (!isOpen) return;
            setText("");
            setPriority("normal");
            setListId((lists.find((list) => list.id === defaultListId) || lists[0])?.id || "");
        }, [isOpen]);

        if (!isOpen) return null;

        const createTask = (e) => {
            e.preventDefault();
            const trimmed = text.trim();
            if (!trimmed) return;
            onCreate({ text: trimmed, priority, listId });
        };

        const selectClass = "flex-1 min-w-0 p-3 border-2 border-stone-200 rounded-xl outline-none bg-white text-stone-700";

        return (
            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
                <div className="bg-white rounded-2xl p-6 w-full max-w-2xl h-[80vh] flex flex-col">
                    <h3 className="text-xl font-bold text-stone-800 mb-4">Add Task to Session</h3>

                    <form onSubmit={createTask} className="mb-5 pb-5 border-b-2 border-stone-100">
                        <input
                            autoFocus
                            type="text"
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            placeholder="Create a new task..."
                            aria-label="New task"
                            className="w-full p-3 mb-3 border-2 border-stone-200 rounded-xl outline-none focus:border-lime-400"
                        />
                        <div className="flex gap-3">
                            <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority" className={selectClass}>
                                {PRIORITY_ORDER.map((p) => (
                                    <option key={p} value={p}>{PRIORITY_UI[p].label}</option>
                                ))}
                            </select>
                            {lists.length > 1 && (
                                <select value={listId} onChange={(e) => setListId(e.target.value)} aria-label="List" className={selectClass}>
                                    {lists.map((list) => (
                                        <option key={list.id} value={list.id}>{list.name}</option>
                                    ))}
                                </select>
                            )}
                            <button
                                type="submit"
                                disabled={!text.trim()}
                                className="bg-gradient-to-r from-lime-400 to-green-500 text-white px-5 py-3 rounded-xl font-bold whitespace-nowrap disabled:from-stone-300 disabled:to-stone-300"
                            >
                                Create &amp; Add
                            </button>
                        </div>
                    </form>

                    <div className="text-xs font-bold text-stone-400 uppercase tracking-wider mb-2">Or pick an existing task</div>

                    <div className="overflow-y-auto flex-1 space-y-2 mb-4">
                        {tasks.length === 0 && <p className="text-stone-500 text-center">No available tasks.</p>}

                        {tasks.map((task) => (
                            <button
                                key={task.id}
                                onClick={() => onAdd(task)}
                                className={`w-full text-left p-3 rounded-xl border-2 flex items-center transition-colors ${(PRIORITY_STYLES[normalizePriority(task.priority)] || PRIORITY_STYLES.normal).bg} ${(PRIORITY_STYLES[normalizePriority(task.priority)] || PRIORITY_STYLES.normal).border}`}
                            >
                                <div className={`w-3 h-3 rounded-full mr-3 ${(PRIORITY_UI[normalizePriority(task.priority)] || PRIORITY_UI.normal).dot}`} />
                                <span className={`font-medium ${normalizePriority(task.priority) === "urgent" ? "font-bold" : ""}`}>{task.text}</span>
                                <Icons.Plus size={16} className="ml-auto text-stone-600" />
                            </button>
                        ))}
                    </div>

                    <button onClick={onClose} className="bg-stone-200 text-stone-700 p-3 rounded-xl font-bold">Close</button>
                </div>
            </div>
        );
    };

    const SessionScreen = ({ session, modeId, lists, timeRemainingSec, elapsedSec, onExtend, onComplete, onCreateTask, defaultListId, onAddSubtasksToTask, onUpdate, onDeleteSubtask }) => {
        const base = session || { duration: 25 * 60, startTime: new Date(), tasks: [], completedTasks: [] };
        const timeRemaining = Number(timeRemainingSec) || 0;
        const totalPlanned = Number(base.duration) || 0;
        const isIndefinite = !!base.isIndefinite;

        const [tasks, setTasks] = useState(Array.isArray(base.tasks) ? base.tasks : []);
        const [completedIds, setCompletedIds] = useState(
            Array.isArray(base.completedTasks) ? base.completedTasks.map((task) => task?.id).filter(Boolean) : []
        );
        const [focusedTaskId, setFocusedTaskId] = useState(base.focusedTaskId || null);
        const [isFocusMode, setIsFocusMode] = useState(!!base.isFocusMode);
        const [expandedTaskIds, setExpandedTaskIds] = useState([]);
        const [draggedTaskId, setDraggedTaskId] = useState(null);
        const [dragOverTaskId, setDragOverTaskId] = useState(null);

        const [showAddModal, setShowAddModal] = useState(false);
        const [showExtendModal, setShowExtendModal] = useState(false);
        const [showCongratsModal, setShowCongratsModal] = useState(false);
        const [taskForSubtasks, setTaskForSubtasks] = useState(null);
        const [congratsMessage, setCongratsMessage] = useState("");
        const [congratsArmed, setCongratsArmed] = useState(true);
        const [editingSubtask, setEditingSubtask] = useState(null);
        const [editingSubtaskText, setEditingSubtaskText] = useState("");
        const editingSubtaskInputRef = useRef(null);

        useEffect(() => {
            if (editingSubtaskInputRef.current) {
                editingSubtaskInputRef.current.focus();
                editingSubtaskInputRef.current.select();
            }
        }, [editingSubtask]);

        const orderedTasks = React.useMemo(() => {
            const incomplete = tasks.filter((task) => !completedIds.includes(task.id));
            const focusedIndex = incomplete.findIndex((task) => task.id === focusedTaskId);
            if (focusedIndex > 0) {
                const [focusedTask] = incomplete.splice(focusedIndex, 1);
                incomplete.unshift(focusedTask);
            }
            const complete = tasks.filter((task) => completedIds.includes(task.id));
            return [...incomplete, ...complete];
        }, [tasks, completedIds, focusedTaskId]);

        const incompleteIds = React.useMemo(
            () => orderedTasks.filter((task) => !completedIds.includes(task.id)).map((task) => task.id),
            [orderedTasks, completedIds]
        );
        const hasFocusedTask = !!focusedTaskId && incompleteIds.includes(focusedTaskId);

        const CONGRATS_MESSAGES = React.useMemo(
            () => [
                "You finished every task you picked. That's real momentum.",
                "Clean sweep. You followed through and closed it out.",
                "Nice. You cleared the whole list for this session.",
                "That was focused work. You did what you said you'd do.",
                "All planned tasks done. You earned a small victory lap.",
                "You just completed everything you set out to do. Strong.",
                "Session plan complete. Keep this streak going.",
                "You delivered. Every task checked off.",
            ],
            []
        );

        useEffect(() => {
            if (!tasks.length) return;

            const anyIncomplete = tasks.some((task) => !completedIds.includes(task.id));
            if (anyIncomplete) {
                if (!congratsArmed) setCongratsArmed(true);
                return;
            }

            if (!congratsArmed) return;

            const msg = CONGRATS_MESSAGES[Math.floor(Math.random() * CONGRATS_MESSAGES.length)];
            setCongratsMessage(msg);
            setShowCongratsModal(true);
            setCongratsArmed(false);
        }, [tasks, completedIds, congratsArmed, CONGRATS_MESSAGES]);

        useEffect(() => {
            if (!session) return;
            session.tasks = tasks;
            session.focusedTaskId = focusedTaskId;
            session.isFocusMode = isFocusMode;

            const completed = tasks.filter((task) => completedIds.includes(task.id));
            session.completedTasks = completed.map((task) => ({ id: task.id, text: task.text, priority: task.priority || "" }));

            // Changing the session object in place doesn't trigger App's own save,
            // so save it here to keep these changes if the page is reloaded.
            Stru.storage.save("stru-active-session", session);
        }, [session, tasks, completedIds, focusedTaskId, isFocusMode]);

        useEffect(() => {
            if (!focusedTaskId) return;

            const focusedTaskStillActive = tasks.some((task) => task.id === focusedTaskId && !completedIds.includes(task.id));
            if (focusedTaskStillActive) return;

            const nextFocusedTask = tasks.find((task) => !completedIds.includes(task.id));
            setFocusedTaskId(nextFocusedTask?.id || null);
            if (!nextFocusedTask) setIsFocusMode(false);
        }, [tasks, completedIds, focusedTaskId]);

        const startTime = base.startTime instanceof Date ? base.startTime : new Date(base.startTime || Date.now());
        const estFinish = new Date(startTime.getTime() + totalPlanned * 1000);
        const progress = totalPlanned > 0 ? ((totalPlanned - timeRemaining) / totalPlanned) * 100 : 0;

        const getSubtaskStats = (task) => {
            const subtasks = Array.isArray(task?.subtasks) ? task.subtasks : [];
            const completed = subtasks.filter((subtask) => subtask.done || subtask.completed).length;
            return { total: subtasks.length, completed };
        };

        const endSession = () => {
            onComplete?.();
        };

        const extendSession = (mins) => {
            const m = Number(mins) || 0;
            if (m <= 0) return;
            onExtend?.(m);
            setShowExtendModal(false);
        };

        const moveTaskBefore = (draggedId, targetId) => {
            if (!draggedId || !targetId || draggedId === targetId) return;

            setTasks((prev) => {
                const incomplete = prev.filter((task) => !completedIds.includes(task.id));
                const complete = prev.filter((task) => completedIds.includes(task.id));
                const draggedIndex = incomplete.findIndex((task) => task.id === draggedId);
                const targetIndex = incomplete.findIndex((task) => task.id === targetId);
                if (draggedIndex === -1 || targetIndex === -1) return prev;

                const nextIncomplete = incomplete.slice();
                const [draggedTask] = nextIncomplete.splice(draggedIndex, 1);
                const insertIndex = nextIncomplete.findIndex((task) => task.id === targetId);
                if (!draggedTask || insertIndex === -1) return prev;
                nextIncomplete.splice(insertIndex, 0, draggedTask);

                return [...nextIncomplete, ...complete];
            });
        };

        const toggleSubtask = (taskId, subtaskId, checked) => {
            setTasks((prev) =>
                prev.map((task) => {
                    if (task.id !== taskId) return task;
                    return {
                        ...task,
                        subtasks: (task.subtasks || []).map((subtask) =>
                            subtask.id === subtaskId
                                ? { ...subtask, done: checked, completed: checked }
                                : subtask
                        ),
                    };
                })
            );
        };

        const completeTask = (id) => {
            const task = tasks.find((item) => item.id === id);
            if (!task) return;

            const stats = getSubtaskStats(task);
            if (stats.total > 0 && stats.completed < stats.total) return;

            setCompletedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
            // Persist to the global task list right away rather than waiting for
            // endSessionAndSave() to read it off the session object — that hand-off
            // relies on a useEffect having flushed first, which can lose the race
            // when a task is completed right as the session auto-ends.
            onUpdate?.(id, { done: true, completed: true });
        };

        const toggleFocusedTask = (id) => {
            if (!id) return;
            setFocusedTaskId((prev) => {
                const next = prev === id ? null : id;
                setIsFocusMode(!!next);
                return next;
            });
        };

        const saveEditingSubtask = (taskId) => {
            const trimmed = editingSubtaskText.trim();
            if (trimmed) {
                setTasks((prev) => prev.map((t) =>
                    t.id !== taskId ? t : {
                        ...t,
                        subtasks: (t.subtasks || []).map((s) =>
                            s.id === editingSubtask?.subtaskId ? { ...s, text: trimmed } : s
                        ),
                    }
                ));
            }
            setEditingSubtask(null);
            setEditingSubtaskText("");
        };

        const deleteSessionSubtask = (taskId, subtaskId) => {
            setTasks((prev) => prev.map((t) =>
                t.id !== taskId ? t : { ...t, subtasks: (t.subtasks || []).filter((s) => s.id !== subtaskId) }
            ));
            onDeleteSubtask?.(taskId, subtaskId);
        };

        const addSessionTask = (task) => {
            if (!task?.id) return;
            setTasks((prev) => {
                if (prev.some((item) => item.id === task.id)) return prev;
                return [...prev, {
                    id: task.id,
                    text: task.text,
                    priority: task.priority || "",
                    listId: task.listId,
                    listName: task.listName || "",
                    subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
                }];
            });
            setShowAddModal(false);
        };

        // Goes into the regular task list too, so it's still there if left unfinished.
        const createSessionTask = (draft) => {
            const task = onCreateTask?.(draft);
            if (!task) return;
            addSessionTask({ ...task, listName: (lists || []).find((list) => list.id === task.listId)?.name || "" });
        };

        const addSessionSubtasks = (lines) => {
            if (!taskForSubtasks?.id) return;

            const subtasks = onAddSubtasksToTask?.(taskForSubtasks.id, lines) || [];
            if (subtasks.length === 0) return;

            setTasks((prev) =>
                prev.map((task) => {
                    if (task.id !== taskForSubtasks.id) return task;
                    return {
                        ...task,
                        subtasks: [...(task.subtasks || []), ...subtasks],
                    };
                })
            );
            setTaskForSubtasks(null);
        };

        const sessionLists = (lists || []).filter((list) => list.modeId === modeId && !list.isVault);
        const modalTasks = loadAvailableTasksForSession(tasks.map((task) => task.id), modeId, lists);

        const removeTaskFromSession = (id) => {
            setTasks((prev) => prev.filter((task) => task.id !== id));
            setCompletedIds((prev) => prev.filter((taskId) => taskId !== id));
            if (focusedTaskId === id) setFocusedTaskId(null);
        };

        return (
            <div className="min-h-screen bg-gradient-to-br from-yellow-50 to-yellow-100 p-8">
                <div className="max-w-6xl mx-auto">
                    <div className="grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-6 items-start">
                        <div className="bg-white p-8 rounded-3xl shadow-sm border-2 border-stone-200 text-center">
                            <h2 className="text-3xl font-semibold text-stone-800 mb-3">Focus Session</h2>

                            <div className="text-6xl font-bold text-green-600 mb-6">{formatTime(isIndefinite ? elapsedSec : timeRemaining)}</div>

                            <div className="flex justify-center items-center space-x-8 mb-6">
                                <div className="text-center">
                                    <div className="text-xs font-bold text-stone-400 uppercase tracking-wider">Started</div>
                                    <div className="text-xl font-bold text-stone-700">
                                        {startTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                    </div>
                                </div>
                                <div className="w-px h-8 bg-stone-300" />
                                <div className="text-center">
                                    <div className="text-xs font-bold text-stone-400 uppercase tracking-wider">Est. Finish</div>
                                    <div className="text-xl font-bold text-stone-700">
                                        {isIndefinite ? "Open" : estFinish.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                    </div>
                                </div>
                            </div>

                            {isIndefinite ? (
                                <div className="text-stone-500 mb-8 flex justify-center items-center">
                                    <Icons.Infinity size={20} className="mr-2" />
                                    Open-ended session
                                </div>
                            ) : (
                                <div className="w-full bg-stone-200 rounded-full h-4 overflow-hidden mb-8">
                                    <div className="bg-gradient-to-r from-lime-400 to-green-500 h-full transition-all duration-1000" style={{ width: `${progress}%` }} />
                                </div>
                            )}

                            <div className="flex flex-col gap-3">
                                {!isIndefinite && (
                                    <button
                                        onClick={() => setShowExtendModal(true)}
                                        className="bg-white text-stone-700 px-6 py-4 rounded-2xl font-bold text-lg hover:bg-stone-50 border-2 border-stone-200 flex items-center justify-center"
                                    >
                                        <Icons.Plus size={20} className="mr-1" /> Extend
                                    </button>
                                )}
                                <button
                                    onClick={endSession}
                                    className="bg-red-500 text-white px-8 py-4 rounded-2xl font-bold text-lg hover:bg-red-600"
                                >
                                    <Icons.Square size={20} className="inline mr-2" />
                                    End Session
                                </button>
                            </div>
                        </div>

                        <div className="bg-white p-6 rounded-2xl shadow-sm border-2 border-stone-200 w-full text-left relative">
                        <div className="flex justify-between items-start gap-4 mb-4">
                            <div>
                                <h3 className="text-xl font-bold text-stone-800">Tasks</h3>
                                <p className="text-sm text-stone-500 mt-1">
                                    Drag to reorder. Click a task title to put it in focus.
                                </p>
                            </div>
                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    disabled={!hasFocusedTask}
                                    onClick={() => setIsFocusMode((prev) => !prev)}
                                    className={`inline-flex items-center gap-3 rounded-full border px-3 py-2 text-sm font-bold transition-all ${isFocusMode ? "border-lime-300 bg-lime-50 text-lime-700 shadow-sm" : "border-stone-200 bg-white text-stone-500"} disabled:opacity-50 disabled:cursor-not-allowed`}
                                    title={hasFocusedTask ? "Toggle focus mode" : "Focus a task first"}
                                >
                                    <span>Focus Mode</span>
                                    <span className={`relative h-6 w-10 rounded-full transition-colors ${isFocusMode ? "bg-lime-400" : "bg-stone-200"}`}>
                                        <span
                                            className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform"
                                            style={{ transform: isFocusMode ? "translateX(16px)" : "translateX(0)" }}
                                        />
                                    </span>
                                </button>
                                <button
                                    onClick={() => setShowAddModal(true)}
                                    className="text-sm font-bold text-green-600 bg-green-50 px-3 py-1.5 rounded-lg border border-green-200 hover:bg-green-100"
                                >
                                    + Add Task
                                </button>
                            </div>
                        </div>

                        <div className="space-y-4">
                            {orderedTasks.map((task) => {
                                const isCompleted = completedIds.includes(task.id);
                                const priority = normalizePriority(task.priority);
                                const stats = getSubtaskStats(task);
                                const isExpanded = expandedTaskIds.includes(task.id);
                                const canComplete = stats.total === 0 || stats.completed === stats.total;
                                const isFocused = focusedTaskId === task.id && !isCompleted;
                                const isDragTarget = dragOverTaskId === task.id && draggedTaskId !== task.id;
                                const isMinimizedByFocusMode = isFocusMode && hasFocusedTask && !isFocused && !isCompleted;
                                const rowBaseClass = isCompleted
                                    ? "bg-lime-50 border-lime-300 opacity-60"
                                    : `${(PRIORITY_STYLES[priority] || PRIORITY_STYLES.normal).bg} ${(PRIORITY_STYLES[priority] || PRIORITY_STYLES.normal).border}`;
                                const focusClass = isFocused
                                    ? "z-20 shadow-md scale-[1.01]"
                                    : hasFocusedTask && !isCompleted
                                        ? "opacity-75"
                                        : "";
                                const dragTargetClass = isDragTarget ? "z-10 ring-2 ring-orange-200 border-orange-300" : "";
                                const minimizedClass = isMinimizedByFocusMode
                                    ? "bg-stone-50 border-stone-200 opacity-55 saturate-50 scale-[0.985]"
                                    : "";

                                return (
                                    <div
                                        key={task.id}
                                        draggable={!isCompleted}
                                        onDragStart={() => {
                                            if (isCompleted) return;
                                            setDraggedTaskId(task.id);
                                            setDragOverTaskId(task.id);
                                        }}
                                        onDragOver={(e) => {
                                            if (isCompleted || !draggedTaskId || draggedTaskId === task.id) return;
                                            e.preventDefault();
                                            setDragOverTaskId(task.id);
                                        }}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            moveTaskBefore(draggedTaskId, task.id);
                                            setDraggedTaskId(null);
                                            setDragOverTaskId(null);
                                        }}
                                        onDragEnd={() => {
                                            setDraggedTaskId(null);
                                            setDragOverTaskId(null);
                                        }}
                                        className={`p-0 rounded-2xl ${isFocused ? "border-4" : "border-2"} flex items-stretch overflow-visible relative group transition-all duration-200 ${rowBaseClass} ${focusClass} ${dragTargetClass} ${minimizedClass}`}
                                    >
                                        {!isCompleted && (
                                            <div className={`flex flex-col items-center justify-center border-r-2 w-14 flex-shrink-0 transition-colors ${isMinimizedByFocusMode ? "border-stone-200 bg-stone-100/80 text-stone-300" : "border-black/5 bg-white/35 text-stone-400"}`}>
                                                <Icons.GripVertical size={20} />
                                            </div>
                                        )}

                                        <div className="flex-1 p-4 min-w-0">
                                            <div className="flex items-center gap-3">
                                                <PrioritySelector
                                                    currentPriority={priority}
                                                    onSelect={(next) => {
                                                        setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, priority: next } : t));
                                                        onUpdate?.(task.id, { priority: next });
                                                    }}
                                                />
                                                <div className="flex-1 min-w-0">
                                                    <button
                                                        type="button"
                                                        disabled={isCompleted}
                                                        onClick={() => toggleFocusedTask(task.id)}
                                                        className={`block w-full text-left rounded-xl px-2 py-1 -mx-2 transition-colors ${isCompleted ? "cursor-default" : isMinimizedByFocusMode ? "hover:bg-stone-100/80" : "hover:bg-white/50"}`}
                                                    >
                                                        <div className={`text-lg leading-tight ${isCompleted ? "line-through text-stone-500" : isMinimizedByFocusMode ? "text-stone-400 font-medium" : priority === "urgent" ? "text-stone-800 font-bold" : "text-stone-800 font-medium"}`}>
                                                            {task.text}
                                                        </div>
                                                        {isFocused && (
                                                            <div className="mt-2 inline-flex items-center rounded-md bg-green-500 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">
                                                                In Focus
                                                            </div>
                                                        )}
                                                    </button>
                                                    {!isMinimizedByFocusMode && stats.total > 0 && (
                                                        <div className="flex flex-wrap gap-2 mt-2">
                                                            {stats.total > 0 && (
                                                                <button
                                                                    onClick={() => setExpandedTaskIds((prev) => prev.includes(task.id) ? prev.filter((id) => id !== task.id) : [...prev, task.id])}
                                                                    className="px-3 py-1 rounded-full bg-white/75 text-stone-600 text-xs font-bold border border-stone-200"
                                                                >
                                                                    {stats.completed}/{stats.total} subtasks
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                    {isMinimizedByFocusMode && (
                                                        <div className="mt-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-stone-400">
                                                            {stats.total > 0 ? <span>{stats.completed}/{stats.total} subtasks</span> : <span>Queued</span>}
                                                        </div>
                                                    )}
                                                </div>

                                                {!isCompleted && !isMinimizedByFocusMode ? (
                                                    <button
                                                        onClick={() => completeTask(task.id)}
                                                        disabled={!canComplete}
                                                        className="bg-gradient-to-r from-lime-400 to-green-500 text-white w-11 h-11 rounded-xl flex items-center justify-center shadow-sm hover:shadow-md disabled:opacity-50 shrink-0"
                                                        title="Complete task"
                                                        aria-label="Complete task"
                                                    >
                                                        <Icons.Check size={22} />
                                                    </button>
                                                ) : isCompleted ? (
                                                    <Icons.Check size={28} className="text-green-600 mr-2 flex-shrink-0" />
                                                ) : null}

                                                {!isCompleted && isMinimizedByFocusMode && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleFocusedTask(task.id)}
                                                        className="rounded-full border border-stone-200 bg-white px-3 py-2 text-[11px] font-bold uppercase tracking-[0.14em] text-stone-500 hover:border-stone-300 hover:text-stone-700"
                                                        title="Bring into focus"
                                                    >
                                                        Focus
                                                    </button>
                                                )}

                                                {!isCompleted && !isMinimizedByFocusMode && (
                                                    <button
                                                        onClick={() => setTaskForSubtasks(task)}
                                                        className="ml-2 p-2 rounded-lg hover:bg-white/60"
                                                        title="Add subtasks"
                                                        aria-label="Add subtasks"
                                                    >
                                                        <Icons.Plus size={18} className="text-lime-700" />
                                                    </button>
                                                )}

                                                {!isCompleted && !isMinimizedByFocusMode && (
                                                    <button
                                                        onClick={() => removeTaskFromSession(task.id)}
                                                        className="p-2 rounded-lg hover:bg-white/60"
                                                        title="Remove from session"
                                                    >
                                                        <Icons.X size={18} className="text-stone-500" />
                                                    </button>
                                                )}
                                            </div>

                                            {!isMinimizedByFocusMode && isExpanded && stats.total > 0 && (
                                                <div className="mt-4 bg-white/70 rounded-2xl border border-stone-200 p-4 space-y-2">
                                                    {(task.subtasks || []).map((subtask) => (
                                                        <div key={subtask.id} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-stone-50">
                                                            <input
                                                                type="checkbox"
                                                                checked={!!(subtask.done || subtask.completed)}
                                                                onChange={(e) => toggleSubtask(task.id, subtask.id, e.target.checked)}
                                                                className="w-4 h-4 rounded border-stone-300 shrink-0"
                                                            />
                                                            {editingSubtask?.taskId === task.id && editingSubtask?.subtaskId === subtask.id ? (
                                                                <input
                                                                    ref={editingSubtaskInputRef}
                                                                    type="text"
                                                                    value={editingSubtaskText}
                                                                    onChange={(e) => setEditingSubtaskText(e.target.value)}
                                                                    onBlur={() => saveEditingSubtask(task.id)}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === "Enter") { e.preventDefault(); saveEditingSubtask(task.id); }
                                                                        if (e.key === "Escape") { setEditingSubtask(null); setEditingSubtaskText(""); }
                                                                    }}
                                                                    className="flex-1 min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 outline-none focus:border-stone-400"
                                                                />
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => { setEditingSubtask({ taskId: task.id, subtaskId: subtask.id }); setEditingSubtaskText(subtask.text || ""); }}
                                                                    className={`flex-1 min-w-0 text-left text-sm rounded-lg px-2 py-1 -mx-2 ${subtask.done || subtask.completed ? "line-through text-stone-400" : "text-stone-700"}`}
                                                                >
                                                                    {subtask.text}
                                                                </button>
                                                            )}
                                                            {editingSubtask?.subtaskId !== subtask.id && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => deleteSessionSubtask(task.id, subtask.id)}
                                                                    className="p-1 rounded hover:bg-red-50 text-stone-300 hover:text-red-500 transition-colors shrink-0"
                                                                    title="Delete subtask"
                                                                >
                                                                    <Icons.Trash2 size={14} />
                                                                </button>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        </div>
                    </div>
                </div>

                <SessionAddTaskModal
                    isOpen={showAddModal}
                    onClose={() => setShowAddModal(false)}
                    tasks={modalTasks}
                    lists={sessionLists}
                    defaultListId={defaultListId}
                    onAdd={addSessionTask}
                    onCreate={createSessionTask}
                />

                <Stru.Modals.AddSubtasksModal
                    isOpen={!!taskForSubtasks}
                    onClose={() => setTaskForSubtasks(null)}
                    task={taskForSubtasks}
                    onAdd={addSessionSubtasks}
                />

                {Stru.Modals && Stru.Modals.CongratsModal && (
                    <Stru.Modals.CongratsModal
                        isOpen={showCongratsModal}
                        message={congratsMessage}
                        onEndSession={() => {
                            setShowCongratsModal(false);
                            endSession();
                        }}
                        onAddMoreTasks={() => {
                            setShowCongratsModal(false);
                            setShowAddModal(true);
                        }}
                        onClose={() => setShowCongratsModal(false)}
                    />
                )}

                {Stru.Modals && Stru.Modals.ExtensionModal && (
                    <Stru.Modals.ExtensionModal
                        isOpen={showExtendModal}
                        onClose={() => setShowExtendModal(false)}
                        onConfirm={extendSession}
                        title="Extend Session"
                        themeColor="green"
                    />
                )}
            </div>
        );
    };

    const SessionSummaryScreen = ({ sessions }) => {
        const last = sessions[sessions.length - 1];
        if (!last) return null;

        return (
            <div className="min-h-screen bg-gradient-to-br from-orange-100 via-yellow-50 to-rose-100 p-8">
                <div className="max-w-3xl mx-auto text-center">
                    <div className="flex justify-center mb-4">
                        <Icons.Check size={56} className="text-green-500" />
                    </div>

                    <h2 className="text-5xl font-semibold text-stone-800 mb-4">Session Complete!</h2>

                    <div className="bg-white p-10 rounded-3xl shadow-lg border-2 border-stone-200 mb-8">
                        <div className="grid grid-cols-3 gap-4 mb-8">
                            <div className="p-4 bg-rose-50 rounded-xl border-2 border-rose-200">
                                <div className="text-4xl font-bold text-rose-500">{last.actualDuration}</div>
                                <div>Minutes</div>
                            </div>

                            <div className="p-4 bg-lime-50 rounded-xl border-2 border-lime-200">
                                <div className="text-4xl font-bold text-green-500">{last.completedTasks.length}</div>
                                <div>Tasks Done</div>
                            </div>

                            <div className="p-4 bg-orange-50 rounded-xl border-2 border-orange-200">
                                <div className="text-4xl font-bold text-orange-400">
                                    {last.tasks.length > 0 ? Math.round((last.completedTasks.length / last.tasks.length) * 100) : 0}%
                                </div>
                                <div>Success</div>
                            </div>
                        </div>
                    </div>

                    <div className="flex space-x-4">
                        <button
                            onClick={() => Stru.router.go("/home")}
                            className="flex-1 bg-stone-600 text-white p-5 rounded-xl font-bold text-xl hover:bg-stone-700 transition-colors"
                        >
                            Home
                        </button>

                        <button
                            onClick={() => Stru.router.go("/break")}
                            className="flex-1 bg-gradient-to-r from-orange-400 to-rose-400 text-white p-5 rounded-xl font-bold text-xl"
                        >
                            Take Break
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    Stru.Screens = Stru.Screens || {};
    Stru.Screens.SessionScreen = SessionScreen;
    Stru.Screens.SessionSummaryScreen = SessionSummaryScreen;
})();

(() => {
    window.Stru = window.Stru || {};
    const Stru = window.Stru;
    const { Icons } = Stru;

    const priorityColors = {
        urgent: {
            bg: "bg-[#f7d6d1]",
            border: "border-[#c8402c]",
            text: "text-[#7a2418]",
            dot: "bg-[#c8402c]",
            label: "Urgent",
        },
        meetings: {
            bg: "bg-[#dfe2f5]",
            border: "border-[#6d73bd]",
            text: "text-[#3a3f7a]",
            dot: "bg-[#6d73bd]",
            label: "Meetings",
        },
        top: {
            bg: "bg-rose-100",
            border: "border-rose-400",
            text: "text-rose-700",
            dot: "bg-rose-400",
            label: "Top",
        },
        high: {
            bg: "bg-orange-100",
            border: "border-orange-400",
            text: "text-orange-700",
            dot: "bg-orange-400",
            label: "High",
        },
        normal: {
            bg: "bg-yellow-50",
            border: "border-yellow-300",
            text: "text-yellow-700",
            dot: "bg-yellow-400",
            label: "Normal",
        },
        low: {
            bg: "bg-stone-100",
            border: "border-stone-300",
            text: "text-stone-600",
            dot: "bg-stone-400",
            label: "Low",
        },
        optional: {
            bg: "bg-green-100",
            border: "border-green-400",
            text: "text-green-700",
            dot: "bg-green-400",
            label: "Optional",
        },
    };

    const priorityTrackColors = {
        urgent: "bg-[#eeb3a8]",
        meetings: "bg-[#c3c7ec]",
        top: "bg-rose-200",
        high: "bg-orange-200",
        normal: "bg-yellow-200",
        low: "bg-stone-200",
        optional: "bg-green-200",
    };

    const PRIORITY_KEYS = ["urgent", "meetings", "top", "high", "normal", "low", "optional"];

    const normalizePriority = (p) => p || "normal";

    const computePrioritiesFromTasks = (tasks = []) => {
        const stats = {
            urgent: { active: 0, completed: 0 },
            meetings: { active: 0, completed: 0 },
            top: { active: 0, completed: 0 },
            high: { active: 0, completed: 0 },
            normal: { active: 0, completed: 0 },
            low: { active: 0, completed: 0 },
            optional: { active: 0, completed: 0 },
        };

        tasks.forEach((t) => {
            const p = normalizePriority(t.priority);
            const key = priorityColors[p] ? p : "normal";
            if (t.done || t.completed) stats[key].completed += 1;
            else stats[key].active += 1;
        });

        return stats;
    };

    const secondaryActions = [
        {
            key: "break",
            label: "Break",
            icon: Icons.Coffee,
            iconClass: "text-orange-400",
            borderClass: "border-orange-200",
            hoverClass: "hover:bg-orange-50",
            onClick: () => Stru.router.go("/break"),
        },
        {
            key: "history",
            label: "History",
            icon: Icons.Calendar,
            iconClass: "text-indigo-400",
            borderClass: "border-indigo-200",
            hoverClass: "hover:bg-indigo-50",
            onClick: () => Stru.router.go("/history"),
        },
    ];

    const openReport = () => Stru.router.go("/work-session-report");

    const formatWorkTime = (minutes) => {
        const total = Math.max(0, Math.round(minutes));
        const h = Math.floor(total / 60);
        const m = total % 60;
        return h > 0 ? `${h}h ${m}m` : `${m}m`;
    };

    // Minutes worked in the active mode during the current (or last) work period,
    // counting a running session live. Same sessions as the Report's "Work Time",
    // limited to one mode.
    const computeModeWorkTime = ({ sessions, workEvents, activeSession, activeModeId, lists, now }) => {
        const { getWorkSessionWindow, filterSessionsToWorkSession } = Stru.state;
        const window = getWorkSessionWindow(workEvents || [], sessions || [], now);
        if (!window) return { state: "none", minutes: 0, running: false };

        const finished = filterSessionsToWorkSession(sessions || [], workEvents || [], now)
            .filter((session) => Stru.state.getSessionModeId(session, lists) === activeModeId)
            .reduce((sum, session) => sum + (Number(session.actualDuration) || 0), 0);

        let live = 0;
        const running = !!activeSession && (activeSession.modeId || activeModeId) === activeModeId;
        if (running) {
            const start = Stru.utils.toDate(activeSession.startTime);
            if (start) {
                const elapsed = (now - start) / 60000;
                const cap = (Number(activeSession.duration) || 0) / 60 || elapsed;
                live = Math.max(0, Math.min(elapsed, cap));
            }
        }

        return { state: window.isOpen ? "open" : "ended", minutes: finished + live, running };
    };

    const HomeScreen = ({
        onOpenSettings,
        onStartDay,
        onEndDay,
        tasks = [],
        allTasks,
        lists = [],
        modes = [],
        activeModeId,
        onSwitchMode,
        activeTasksCount,
        workSessionCount = 0,
        priorities,
        sessions = [],
        workEvents = [],
        activeSession = null,
    }) => {
        const otherModes = modes.filter((mode) => mode.id !== activeModeId);
        const otherModeCounts = otherModes.map((mode) => {
            const modeListIds = new Set(
                lists.filter((list) => list.modeId === mode.id && !list.isVault).map((list) => list.id)
            );
            const pending = (allTasks || tasks).filter(
                (task) => modeListIds.has(task.listId) && !(task.done || task.completed)
            ).length;
            return { mode, pending };
        });
        const activeCount =
            typeof activeTasksCount === "number"
                ? activeTasksCount
                : tasks.filter((t) => !(t.done || t.completed)).length;
        const completedTaskCount = tasks.filter((t) => t.done || t.completed).length;
        const totalTaskCount = tasks.length;
        const overallCompletionRate = totalTaskCount > 0
            ? Math.round((completedTaskCount / totalTaskCount) * 100)
            : 0;
        const [now, setNow] = React.useState(new Date());

        const overview = priorities || computePrioritiesFromTasks(tasks);
        const overviewRows = PRIORITY_KEYS.map((key) => {
            const colors = priorityColors[key];
            const stats = overview[key];
            return {
                key: key || "none",
                label: colors.label,
                textClass: colors.text,
                dotClass: colors.dot,
                fillClass: colors.dot,
                trackClass: priorityTrackColors[key],
                total: (stats.active || 0) + (stats.completed || 0),
                completed: stats.completed || 0,
            };
        }).filter((row) => row.total > 0);
        const totalRow = {
            key: "total",
            label: "Total",
            textClass: "text-stone-600",
            dotClass: "bg-stone-600",
            fillClass: "bg-stone-600",
            trackClass: "bg-stone-300",
            total: totalTaskCount,
            completed: completedTaskCount,
        };
        const maxTotal = [...overviewRows, totalRow].reduce((max, row) => Math.max(max, row.total), 0);

        React.useEffect(() => {
            const timer = setInterval(() => setNow(new Date()), 1000);
            return () => clearInterval(timer);
        }, []);

        const workTime = computeModeWorkTime({ sessions, workEvents, activeSession, activeModeId, lists, now });
        const activeModeName = modes.find((mode) => mode.id === activeModeId)?.name || "";

        const dateText = now.toLocaleDateString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
        });
        const timeText = now.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
        });

        return (
            <div className="min-h-screen bg-gradient-to-br from-orange-100 via-yellow-50 to-rose-100 p-8">
                <div className="max-w-[68rem] mx-auto">
                    {modes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-3 mb-5">
                            <div className="flex items-center gap-2">
                                {modes.map((mode) => {
                                    const isActive = mode.id === activeModeId;
                                    return (
                                        <button
                                            key={mode.id}
                                            onClick={() => onSwitchMode?.(mode.id)}
                                            className={`px-3 py-1 rounded-md whitespace-nowrap font-semibold text-sm transition-all ${isActive
                                                    ? "bg-stone-800/10 text-stone-800"
                                                    : "bg-transparent text-stone-400 hover:bg-stone-800/5 hover:text-stone-600"
                                                }`}
                                        >
                                            {mode.name}
                                        </button>
                                    );
                                })}
                            </div>

                            {otherModeCounts.length > 0 && (
                                <div className="flex items-center gap-2 text-xs">
                                    {otherModeCounts.map(({ mode, pending }) => (
                                        <button
                                            key={mode.id}
                                            onClick={() => onSwitchMode?.(mode.id)}
                                            className="px-2.5 py-1 rounded-full bg-white/50 text-stone-400 hover:text-stone-600 hover:bg-white/80 font-medium transition-colors"
                                        >
                                            {mode.name}: {pending} pending
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_270px] gap-5 mb-10 items-end">
                        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                            <div className="flex items-center gap-4 text-center md:text-left">
                                <img
                                    src="./stru-logo.png"
                                    alt="Stru logo"
                                    className="w-16 h-16 object-contain shrink-0"
                                />
                                <div>
                                    <h1 className="text-4xl font-semibold text-stone-800">Stru</h1>
                                    <p className="text-xl text-stone-600">Structured Focus System</p>
                                </div>
                            </div>

                            <div className="flex justify-start md:justify-end">
                                <div className="flex items-center gap-4 rounded-2xl bg-white/25 px-5 py-3">
                                    <div className="flex items-center gap-3">
                                        <Icons.Calendar size={18} className="text-orange-400" />
                                        <span className="text-base text-stone-600">{dateText}</span>
                                    </div>
                                    <div className="text-stone-300">|</div>
                                    <div className="flex items-center gap-3">
                                        <Icons.Clock size={18} className="text-orange-400" />
                                        <span className="text-base text-stone-600">{timeText}</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-start xl:justify-end">
                            <div className="flex gap-3">
                                <button
                                    onClick={onStartDay}
                                    className="w-12 h-12 bg-transparent text-orange-400 border-2 border-orange-300 rounded-xl flex items-center justify-center transition-colors hover:text-rose-500 hover:border-rose-400"
                                    aria-label="Start day"
                                    title="Start day"
                                >
                                    <Icons.Sun size={20} />
                                </button>

                                <button
                                    onClick={onEndDay}
                                    className="w-12 h-12 bg-transparent text-orange-400 border-2 border-orange-300 rounded-xl flex items-center justify-center transition-colors hover:text-purple-700 hover:border-purple-700"
                                    aria-label="End day"
                                    title="End day"
                                >
                                    <Icons.Moon size={20} />
                                </button>

                                <button
                                    onClick={onOpenSettings}
                                    className="w-12 h-12 bg-transparent text-orange-400 border-2 border-orange-300 rounded-xl flex items-center justify-center transition-colors hover:text-stone-600 hover:border-stone-300"
                                    aria-label="Settings"
                                    title="Settings"
                                >
                                    <Icons.Settings size={19} />
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_270px] gap-5 items-start">
                        <div className="space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <button
                                    onClick={() => Stru.router.go("/master-list")}
                                    className="bg-gradient-to-br from-rose-400 to-orange-400 p-6 rounded-3xl hover:from-rose-500 hover:to-orange-500 transition-all text-left"
                                >
                                    <Icons.CheckSquare size={40} className="text-white mb-3" />
                                    <h3 className="text-2xl font-bold text-white mb-1">Master Task List</h3>
                                    <p className="text-rose-50 text-base">Manage all your tasks</p>

                                    <div className="mt-4 bg-white/20 rounded-xl p-2 px-3 flex justify-between items-center text-white">
                                        <span className="font-medium text-sm">Active Tasks</span>
                                        <span className="text-xl font-bold">{activeCount}</span>
                                    </div>
                                </button>

                                <button
                                    onClick={() => Stru.router.go("/plan-session")}
                                    className="bg-gradient-to-br from-lime-400 to-green-500 p-6 rounded-3xl hover:from-lime-500 hover:to-green-600 transition-all text-left"
                                >
                                    <Icons.Clock size={40} className="text-white mb-3" />
                                    <h3 className="text-2xl font-bold text-white mb-1">Start Work Session</h3>
                                    <p className="text-lime-50 text-base">Plan and begin focused work</p>

                                    <div className="mt-4 bg-white/20 rounded-xl p-2 px-3 flex justify-between items-center text-white">
                                        <span className="font-medium text-sm">Workday Sessions</span>
                                        <span className="text-xl font-bold">{workSessionCount}</span>
                                    </div>
                                </button>
                            </div>

                            <div className="bg-white px-8 pt-8 pb-10 rounded-2xl border-2 border-stone-200 min-h-[21rem]">
                                <h4 className="text-xl font-bold mb-6 text-stone-800">Task Overview</h4>
                                <div className="space-y-5">
                                    {[...overviewRows, { key: "divider" }, totalRow].map((row) => {
                                        if (row.key === "divider") return <div key="divider" className="border-t-2 border-stone-100" />;
                                        const totalWidth = maxTotal > 0 ? (row.total / maxTotal) * 100 : 0;
                                        const completedWidth = row.total > 0 ? (row.completed / row.total) * 100 : 0;

                                        return (
                                            <div key={row.key} className="grid grid-cols-[170px_minmax(0,1fr)_70px] gap-4 items-center">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className={`${row.dotClass} w-3 h-3 rounded-full shrink-0`} />
                                                    <div className={`text-sm font-bold uppercase tracking-wide ${row.textClass}`}>
                                                        {row.label}
                                                    </div>
                                                </div>

                                                <div className="h-5 flex items-center">
                                                    <div
                                                        className={`h-5 rounded-full overflow-hidden ${row.trackClass}`}
                                                        style={{ width: `${totalWidth}%`, minWidth: row.total > 0 ? "3rem" : "0" }}
                                                    >
                                                        <div
                                                            className={`h-full rounded-full ${row.fillClass}`}
                                                            style={{ width: `${completedWidth}%` }}
                                                        />
                                                    </div>
                                                </div>

                                                <div className={`text-right text-sm font-bold ${row.textClass}`}>
                                                    {row.completed}/{row.total}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        <div className="space-y-5">
                            <aside className="bg-white/85 rounded-3xl border-2 border-white/90 px-5 pt-7 pb-6">
                                <div className="text-xs font-bold uppercase tracking-[0.18em] text-stone-400 mb-6 px-2">
                                    Quick Access
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    {secondaryActions.map((action) => {
                                        const ActionIcon = action.icon;
                                        return (
                                            <button
                                                key={action.key}
                                                onClick={action.onClick}
                                                className={`bg-white min-h-[6.15rem] px-3 py-2 rounded-2xl border-2 flex flex-col items-center justify-center text-center gap-2 transition-colors ${action.borderClass} ${action.hoverClass}`}
                                            >
                                                <ActionIcon size={26} className={action.iconClass} />
                                                <h3 className="text-sm font-semibold text-stone-800">{action.label}</h3>
                                            </button>
                                        );
                                    })}
                                </div>
                            </aside>

                            <button
                                type="button"
                                onClick={openReport}
                                title="Open the work session report"
                                className="w-full bg-white/85 rounded-3xl border-2 border-white/90 pl-5 pr-4 py-5 flex items-center gap-3 text-left transition-colors hover:bg-white hover:border-rose-200 group"
                            >
                                <div className="relative w-10 h-10 rounded-2xl bg-rose-50 flex items-center justify-center shrink-0">
                                    <Icons.Clock size={22} className="text-rose-400" />
                                    {workTime.running && (
                                        <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
                                        </span>
                                    )}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-xs font-bold uppercase tracking-[0.14em] text-stone-400 truncate">
                                        Work Time
                                        <span className="normal-case tracking-normal font-semibold text-stone-400/80">
                                            {activeModeName ? ` · ${activeModeName}` : ""}
                                        </span>
                                    </div>
                                    <div className={`font-bold whitespace-nowrap leading-tight mt-0.5 ${workTime.state === "none" ? "text-base text-stone-300" : "text-2xl text-stone-800"}`}>
                                        {workTime.state === "none" ? "Not started" : formatWorkTime(workTime.minutes)}
                                        {workTime.state === "ended" && (
                                            <span className="ml-2 text-[11px] font-semibold text-stone-400 align-middle">last period</span>
                                        )}
                                    </div>
                                </div>
                                <Icons.ChevronDown size={16} className="-rotate-90 text-stone-300 group-hover:text-rose-400 transition-colors shrink-0" />
                            </button>

                            <button
                                type="button"
                                onClick={openReport}
                                title="Open the work session report"
                                className="w-full block bg-white/85 rounded-3xl border-2 border-white/90 px-5 py-7 text-left transition-colors hover:bg-white hover:border-lime-200"
                            >
                                <div className="text-xs font-bold uppercase tracking-[0.18em] text-stone-400 mb-6 px-2">
                                    Completion
                                </div>
                                <div className="flex items-center gap-3">
                                    <div className="relative w-32 h-32 shrink-0">
                                        <svg className="w-full h-full" viewBox="0 0 36 36">
                                            <path
                                                className="text-stone-100"
                                                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth="3.5"
                                            />
                                            <path
                                                className="text-lime-500"
                                                strokeDasharray={`${overallCompletionRate}, 100`}
                                                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth="3.5"
                                            />
                                        </svg>

                                        <div className="absolute inset-0 flex flex-col items-center justify-center text-stone-800">
                                            <span className="text-[1.7rem] font-bold">{overallCompletionRate}%</span>
                                            <span className="text-[10px] text-stone-500 font-bold uppercase tracking-wide">Complete</span>
                                        </div>
                                    </div>

                                    <div className="flex-1 flex flex-col gap-3">
                                        <div className="bg-stone-50 rounded-2xl border border-stone-200 px-2 py-2.5 text-center">
                                            <div className="text-base font-bold text-stone-800">{completedTaskCount}</div>
                                            <div className="text-[10px] font-bold uppercase tracking-wide text-stone-400">Done</div>
                                        </div>
                                        <div className="bg-stone-50 rounded-2xl border border-stone-200 px-2 py-2.5 text-center">
                                            <div className="text-base font-bold text-stone-800">{totalTaskCount}</div>
                                            <div className="text-[10px] font-bold uppercase tracking-wide text-stone-400">Total</div>
                                        </div>
                                    </div>
                                </div>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    Stru.Screens = Stru.Screens || {};
    Stru.Screens.HomeScreen = HomeScreen;
})();

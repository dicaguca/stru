// Stru Sync — import tasks from Stoa (localStorage) and Asana (REST API)
// Plain JavaScript, no JSX or build step required.
// Attaches to window.Stru.sync.
//
// Routing rules
// ─────────────────────────────────────────────────────────────────────────────
// Stoa tasks:
//   • In a folder/list whose name starts with "CBF" (CBF, CBF Projects,
//     CBF Cursos…), or with taskType "CBF"
//       → Stru list "CBF"      priority: "normal"
//   • Everything else
//       → Stru list "Personal" priority: "normal"
//
// Asana tasks:
//   • Name starts with "YouTube"
//       → Stru list "YouTube"  priority: "normal"
//   • Everything else
//       → Stru default list    priority: "normal"
//
// When to sync
// ─────────────────────────────────────────────────────────────────────────────
// Sync is triggered by two actions only:
//   1. Clicking "Start Day"  — app.jsx calls Stru.sync.run() after clearing tasks
//   2. "Sync Now" button in Settings modal — user-initiated
// There is no automatic sync on page load or on a timer.
// ─────────────────────────────────────────────────────────────────────────────

(() => {
    'use strict';

    const STORAGE_KEYS = {
        ASANA_PAT:       'stru-sync-asana-pat',
        ASANA_WORKSPACE: 'stru-sync-asana-workspace',
        LAST_SYNC:       'stru-sync-last',
    };

    const ASANA_BASE = 'https://app.asana.com/api/1.0';

    // ── tiny helpers ──────────────────────────────────────────────────────────

    const uid = () =>
        (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? crypto.randomUUID()
            : Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

    /** True when a YYYY-MM-DD string is today or in the past. */
    const isDueOrOverdue = (dateStr) => {
        if (!dateStr) return false;
        const due = new Date(dateStr + 'T00:00:00');
        const cutoff = new Date();
        cutoff.setHours(23, 59, 59, 999);
        return due <= cutoff;
    };

    const loadTasksFromStorage = () => {
        try {
            const raw = localStorage.getItem('stru-tasks');
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
    };

    const saveTasksToStorage = (tasks) => {
        localStorage.setItem('stru-tasks', JSON.stringify(tasks));
    };

    // ── Stru list lookup ──────────────────────────────────────────────────────

    /** Read the current Stru lists from localStorage. */
    const loadStruLists = () => {
        try {
            const raw = localStorage.getItem('stru-lists');
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
    };

    /**
     * Find the Stru list ID whose name matches (case-insensitive).
     * Returns null if not found — caller falls back to default list.
     */
    const findListIdByName = (struLists, name) => {
        if (!name) return null;
        const lower = name.toLowerCase().trim();
        return struLists.find(l => l.name?.toLowerCase().trim() === lower)?.id || null;
    };

    /**
     * Find the list a synced task should land in by Mode membership, not by
     * list name. Modes are fixed IDs the user can't rename, unlike lists —
     * so this survives the user renaming their CBF/Personal list, whereas a
     * pure name lookup would silently fall back to the default list the
     * moment the name no longer matches.
     * Prefers a non-Vault list in that mode; falls back to the mode's Vault
     * if that's the only list there yet; falls back to name-based lookup as
     * a last resort (e.g. running before the app's mode-migration effect).
     */
    const findListIdForMode = (struLists, modeId, fallbackName) => {
        const inMode = (struLists || []).filter(l => l.modeId === modeId);
        const nonVault = inMode.find(l => !l.isVault);
        if (nonVault) return nonVault.id;
        if (inMode.length > 0) return inMode[0].id;
        return findListIdByName(struLists, fallbackName);
    };

    // ── Asana REST helpers ────────────────────────────────────────────────────

    const asanaFetch = async (path, pat, options = {}) => {
        const res = await fetch(`${ASANA_BASE}${path}`, {
            ...options,
            headers: {
                Authorization: `Bearer ${pat}`,
                Accept: 'application/json',
                'Content-Type': 'application/json',
                ...(options.headers || {}),
            },
        });
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw new Error(`Asana ${res.status}: ${body.slice(0, 200)}`);
        }
        return res.json();
    };

    const fetchAsanaWorkspaces = async (pat) => {
        const data = await asanaFetch('/workspaces?opt_fields=gid,name', pat);
        return data.data || [];
    };

    const fetchAsanaMe = async (pat) => {
        const data = await asanaFetch('/users/me?opt_fields=gid,name,email', pat);
        return data.data;
    };

    /**
     * Fetch tasks from Asana's "My Tasks" list that are due today or overdue.
     * Tasks without a due date are never imported.
     *
     * Uses the user_task_list endpoint rather than the search API so that
     * subtasks assigned to the user are also returned (search excludes subtasks).
     */
    const fetchAsanaDueTasks = async (pat, workspaceGid) => {
        const me = await fetchAsanaMe(pat);

        // Get the GID of the user's personal "My Tasks" list for this workspace.
        const taskListResp = await asanaFetch(
            `/users/${me.gid}/user_task_list?workspace=${workspaceGid}&opt_fields=gid`,
            pat
        );
        const taskListGid = taskListResp.data?.gid;
        if (!taskListGid) throw new Error('Could not find Asana user task list');

        // Pull all incomplete tasks from My Tasks (includes subtasks).
        const params = new URLSearchParams({
            opt_fields: 'gid,name,due_on,completed',
            limit: '100',
        });
        const tasksResp = await asanaFetch(
            `/user_task_lists/${taskListGid}/tasks?${params}`,
            pat
        );

        const cutoff = new Date();
        cutoff.setHours(23, 59, 59, 999);

        // Only tasks with a due date of today or earlier. Undated tasks are never
        // imported, even if they sit in the "Today" section — Asana leaves tasks
        // there after their date is removed, so the section isn't a reliable signal.
        return (tasksResp.data || []).filter((t) => {
            if (t.completed || !t.due_on) return false;
            return new Date(t.due_on + 'T00:00:00') <= cutoff;
        });
    };

    const markAsanaTaskComplete = async (pat, gid, completed) => {
        await asanaFetch(`/tasks/${gid}`, pat, {
            method: 'PUT',
            body: JSON.stringify({ data: { completed } }),
        });
    };

    // ── Stoa helpers ──────────────────────────────────────────────────────────

    // Stoa stores data in a Cloudflare KV-backed API. We read/write directly
    // from that API so sync works regardless of what origin Stru is running on.
    // Must match Stoa's getCloudStorageUrl() which uses encodeURIComponent on the key.
    // 'stoa:data' → 'stoa%3Adata' — a different KV key than 'stoa:data'.
    const STOA_CLOUD_URL   = `https://api.sadhanas.app/${encodeURIComponent('stoa:data')}`;
    const STOA_EVENTS_URL  = `https://api.sadhanas.app/${encodeURIComponent('stoa:events')}`;

    // --- sadhanas API sign-in ---
    // The API only answers browsers signed in at https://api.sadhanas.app/auth
    // (a year-long cookie for .sadhanas.app). Every API call goes through here so
    // the cookie is always sent, and a "Sign in to sync" link appears if it's missing.
    const SADHANAS_SIGN_IN_URL = 'https://api.sadhanas.app/auth';

    function showSadhanasSignIn() {
        if (document.getElementById('sadhanas-signin-banner')) return;
        const banner = document.createElement('a');
        banner.id = 'sadhanas-signin-banner';
        banner.href = `${SADHANAS_SIGN_IN_URL}?return=${encodeURIComponent(location.href)}`;
        banner.textContent = 'Not syncing: sign in to sync your data →';
        banner.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;' +
            'background:#2a2e34;color:#fff;padding:10px 18px;border-radius:999px;font:600 14px system-ui,sans-serif;' +
            'text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.25)';
        document.body.appendChild(banner);
    }

    async function sadhanasApiFetch(url, options = {}) {
        const response = await fetch(url, { ...options, credentials: 'include' });
        if (response.status === 401) showSadhanasSignIn();
        return response;
    }

    // Stoa is always available via the cloud — no local detection needed.
    const isStoaAvailable = () => true;

    /**
     * Read Stoa's complete data object from the cloud API.
     * Used by mergeFromStoa() (import) to read tasks due today.
     * Falls back to localStorage if the cloud request fails.
     */
    const readStoaData = async () => {
        // Primary: cloud API
        try {
            const res = await sadhanasApiFetch(STOA_CLOUD_URL);
            if (res.ok) {
                const data = await res.json();
                // Must have tasks array to be valid; return full object unchanged.
                if (data && Array.isArray(data.tasks)) return data;
            }
        } catch {}

        // Fallback: localStorage (only works when on the same origin as Stoa)
        try {
            const raw = localStorage.getItem('stoa:backup');
            if (!raw) return null;
            return JSON.parse(raw) || null;
        } catch { return null; }
    };

    /**
     * True if a Stoa task should be routed to the CBF tab.
     * Matches on:
     *   • taskType === 'CBF'
     *   • task's list name starts with "CBF" (case-insensitive)
     *   • task's list belongs to a folder whose name starts with "CBF"
     *     (case-insensitive): CBF, CBF Projects, CBF Cursos…
     * Keep in step with isTaskCBF in Stoa/script.js, which drives Stoa's
     * Home "Personal / CBF" switch.
     */
    const startsWithCBF = (name) =>
        typeof name === 'string' && name.trim().toLowerCase().startsWith('cbf');

    const isStoaTaskCBF = (stoaTask, lists, folders) => {
        if (stoaTask.taskType === 'CBF') return true;
        const list = (lists || []).find(l => l.id === stoaTask.listId);
        if (!list) return false;
        if (startsWithCBF(list.name)) return true;
        if (list.folderId) {
            const folder = (folders || []).find(f => f.id === list.folderId);
            if (startsWithCBF(folder?.name)) return true;
        }
        return false;
    };

    // ── Stoa write-back (events queue) ───────────────────────────────────────
    //
    // Architecture: Stru never writes to stoa:data at all.
    // Instead it appends a completion event to the stoa:events queue. When
    // Stoa next loads, it fetches and processes the queue using its own
    // toggleTaskComplete() — full recurrence, subtasks, checklists, all
    // properties preserved exactly as Stoa handles them. Stru has zero
    // knowledge of Stoa's data schema beyond the task ID.

    // Serialises all Stoa write-back calls so concurrent completions
    // (e.g. several tasks finished in one session) don't race each other.
    let _stoaWriteQueue = Promise.resolve();

    /**
     * Append an event to stoa:events. Stoa processes the queue on next load.
     * Event types: completeTask / uncompleteTask (taskId),
     *              completeSubtask / uncompleteSubtask (taskId, subtaskId).
     */
    const appendStoaEvent = (fields) => {
        _stoaWriteQueue = _stoaWriteQueue
            .catch(() => {})
            .then(async () => {
                try {
                    const event = { ...fields, at: new Date().toISOString() };
                    const { type } = event;
                    const res = await sadhanasApiFetch(STOA_EVENTS_URL, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ op: 'appendEvent', event }),
                    });
                    if (!res.ok) {
                        const body = await res.text().catch(() => '');
                        console.warn('[Stru Sync] Could not queue Stoa event:', res.status, body.slice(0, 120));
                    } else {
                        console.log('[Stru Sync] Queued event:', type, event.taskId, event.subtaskId || '');
                    }
                } catch (e) {
                    console.warn('[Stru Sync] Could not queue Stoa event:', e);
                }
            });
        return _stoaWriteQueue;
    };

    // ── Core sync logic ───────────────────────────────────────────────────────

    /**
     * Merge Stoa tasks due today/overdue into currentTasks.
     *
     * Routing:
     *   CBF (folder, list, or taskType)  → CBF mode's list,      priority "normal"
     *   Everything else                  → Personal mode's list, priority "normal"
     */
    const mergeFromStoa = async (currentTasks) => {
        const stoa = await readStoaData();
        if (!stoa) return { tasks: currentTasks, added: 0 };

        const struLists   = loadStruLists();
        const defaultId   = window.Stru?.constants?.DEFAULT_LIST_ID || 'default-list';
        const cbfListId   = findListIdForMode(struLists, 'cbf', 'CBF')           || defaultId;
        const personalId  = findListIdForMode(struLists, 'personal', 'Personal') || defaultId;

        const existingIds = new Set(
            currentTasks
                .filter(t => t.sourceApp === 'stoa')
                .map(t => t.sourceId)
        );

        const newTasks = [];
        for (const st of stoa.tasks) {
            if (st.status === 'Done')          continue;   // already complete
            if (st.priority === "Won't do")    continue;   // explicitly deferred
            if (!isDueOrOverdue(st.dueDate))   continue;   // not due today or overdue
            if (existingIds.has(st.id))        continue;   // already in Stru

            const cbf = isStoaTaskCBF(st, stoa.lists, stoa.folders);
            newTasks.push({
                id:        uid(),
                text:      (st.text || st.title || '').toString(),
                priority:  'normal',
                done:      false,
                completed: false,
                createdAt: st.createdAt || Date.now(),
                updatedAt: Date.now(),
                listId:    cbf ? cbfListId : personalId,
                subtasks:  [...(st.subtasks || []), ...(st.checklist || [])].map(c => ({
                    id:        c.id || uid(),
                    text:      (c.text || '').toString(),
                    done:      !!c.done,
                    completed: !!c.done,
                })),
                sourceApp: 'stoa',
                sourceId:  st.id,
            });
        }

        if (newTasks.length === 0) return { tasks: currentTasks, added: 0 };
        return { tasks: [...currentTasks, ...newTasks], added: newTasks.length };
    };

    /**
     * Merge Asana tasks due today/overdue into currentTasks.
     *
     * Routing:
     *   Name starts with "YouTube"  → list "YouTube",      priority "normal"
     *   Everything else             → Stru default list,   priority "normal"
     */
    const mergeFromAsana = async (currentTasks) => {
        const pat   = localStorage.getItem(STORAGE_KEYS.ASANA_PAT);
        const wsGid = localStorage.getItem(STORAGE_KEYS.ASANA_WORKSPACE);
        if (!pat || !wsGid) return { tasks: currentTasks, added: 0 };

        const struLists    = loadStruLists();
        const defaultId    = window.Stru?.constants?.DEFAULT_LIST_ID || 'default-list';
        const youtubeListId = findListIdByName(struLists, 'YouTube') || defaultId;

        let asanaTasks;
        try {
            asanaTasks = await fetchAsanaDueTasks(pat, wsGid);
        } catch (e) {
            console.warn('[Stru Sync] Asana fetch failed:', e.message);
            return { tasks: currentTasks, added: 0, error: e.message };
        }

        const existingIds = new Set(
            currentTasks
                .filter(t => t.sourceApp === 'asana')
                .map(t => t.sourceId)
        );

        const newTasks = [];
        for (const at of asanaTasks) {
            if (existingIds.has(at.gid)) continue;
            const isYouTube = (at.name || '').startsWith('YouTube');
            newTasks.push({
                id:        uid(),
                text:      (at.name || '').toString(),
                priority:  'normal',   // Normal for all Asana tasks
                done:      false,
                completed: false,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                listId:    isYouTube ? youtubeListId : defaultId,
                subtasks:  [],
                sourceApp: 'asana',
                sourceId:  at.gid,
            });
        }

        if (newTasks.length === 0) return { tasks: currentTasks, added: 0 };
        return { tasks: [...currentTasks, ...newTasks], added: newTasks.length };
    };

    // ── Public API ────────────────────────────────────────────────────────────

    /**
     * Run a full sync cycle.
     * Reads from localStorage, merges new tasks, writes back if anything changed.
     * Returns { changed: bool, added: number, error?: string }.
     *
     * Callers are responsible for re-reading stru-tasks and updating React state:
     *   const result = await Stru.sync.run();
     *   if (result.changed) setTasks(loadArray('stru-tasks'));
     */
    const run = async () => {
        const current = loadTasksFromStorage();

        const stoaResult  = await mergeFromStoa(current);
        const asanaResult = await mergeFromAsana(stoaResult.tasks);

        const totalAdded = stoaResult.added + asanaResult.added;
        const changed    = totalAdded > 0;

        if (changed) {
            saveTasksToStorage(asanaResult.tasks);
            localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toISOString());
        }

        return {
            changed,
            added: totalAdded,
            ...(asanaResult.error ? { error: asanaResult.error } : {}),
        };
    };

    /**
     * Called whenever a synced task is marked done or undone in Stru.
     * Pushes the completion state back to the source app.
     */
    const onTaskCompleted = async (task, done) => {
        if (!task?.sourceApp || !task?.sourceId) return;

        if (task.sourceApp === 'stoa') {
            await appendStoaEvent({ type: done ? 'completeTask' : 'uncompleteTask', taskId: task.sourceId });
            return;
        }

        if (task.sourceApp === 'asana') {
            const pat = localStorage.getItem(STORAGE_KEYS.ASANA_PAT);
            if (!pat) return;
            try {
                await markAsanaTaskComplete(pat, task.sourceId, done);
            } catch (e) {
                console.warn('[Stru Sync] Asana completion sync failed:', e.message);
            }
        }
    };

    /**
     * Called whenever a subtask of a synced task is checked or unchecked in Stru.
     * Only Stoa supports this; its subtask/checklist IDs were kept on import.
     * Subtasks added in Stru don't exist in Stoa, so Stoa simply ignores them.
     */
    const onSubtaskCompleted = async (task, subtaskId, done) => {
        if (task?.sourceApp !== 'stoa' || !task?.sourceId || !subtaskId) return;
        await appendStoaEvent({
            type: done ? 'completeSubtask' : 'uncompleteSubtask',
            taskId: task.sourceId,
            subtaskId,
        });
    };

    const getSettings = () => ({
        asanaPat:          localStorage.getItem(STORAGE_KEYS.ASANA_PAT)       || '',
        asanaWorkspaceGid: localStorage.getItem(STORAGE_KEYS.ASANA_WORKSPACE) || '',
        lastSync:          localStorage.getItem(STORAGE_KEYS.LAST_SYNC)       || null,
        stoaAvailable:     isStoaAvailable(),
    });

    const saveSettings = ({ asanaPat, asanaWorkspaceGid } = {}) => {
        if (asanaPat !== undefined) {
            if (asanaPat) localStorage.setItem(STORAGE_KEYS.ASANA_PAT, asanaPat);
            else          localStorage.removeItem(STORAGE_KEYS.ASANA_PAT);
        }
        if (asanaWorkspaceGid !== undefined) {
            if (asanaWorkspaceGid) localStorage.setItem(STORAGE_KEYS.ASANA_WORKSPACE, asanaWorkspaceGid);
            else                   localStorage.removeItem(STORAGE_KEYS.ASANA_WORKSPACE);
        }
    };

    // ── Attach to global namespace ────────────────────────────────────────────

    window.Stru = window.Stru || {};
    window.Stru.sync = {
        run,
        onTaskCompleted,
        onSubtaskCompleted,
        isStoaAvailable,
        fetchAsanaWorkspaces,
        getSettings,
        saveSettings,
        STORAGE_KEYS,
    };
})();

import { supabase } from './supabase';

const LOCAL_KEY = 'nascar_tracker_v4';
const ROW_ID    = 'nascar-pool-2025';

// ── Helpers ────────────────────────────────────────────────
export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export function emptyDriver() {
  return { id: generateId(), name: '', tier: '', finish: '', stageWins: '0' };
}

export function emptyPlayoffs() {
  return { drivers: [] };
}

// Older saved data predates the playoff draft, the learned-driver list, and
// the season archive; fill in the missing slices so pages can rely on them.
function normalize(appData) {
  return { playoffs: emptyPlayoffs(), knownDrivers: [], season: 2026, seasons: {}, ...appData };
}

export function emptyWeek() {
  return {
    id: generateId(),
    raceName: '', track: '', raceDate: '', notes: '', firstPick: '',
    billDrivers: Array.from({ length: 6 }, emptyDriver),
    donDrivers:  Array.from({ length: 6 }, emptyDriver),
    result: null, runningTotal: 0,
    manualBonus: 0, manualBonusNote: '',
    completed: false
  };
}

// ── localStorage helpers ───────────────────────────────────
function localLoad() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

// When this device's copy last matched the cloud. A copy with no stamp (for example one
// saved by an older version of the app) is not trusted and is never shown offline.
const SYNCED_KEY = LOCAL_KEY + '_syncedAt';
function markSynced() {
  try { localStorage.setItem(SYNCED_KEY, new Date().toISOString()); } catch {}
}
function lastSynced() {
  try { return localStorage.getItem(SYNCED_KEY); } catch { return null; }
}

function localSave(data) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(data)); } catch {}
}

// Timestamp of the cloud row this client last loaded or successfully wrote.
// Used for optimistic concurrency so a stale device can't clobber newer data.
let lastKnownUpdatedAt = null;

// True only after this device has read the cloud row (or confirmed it does not exist).
// Until then nothing is written to Supabase, so a device that could not reach the
// database (for example a paused Supabase project) can never push old data over it.
let cloudLoaded = false;

// ── Supabase load ──────────────────────────────────────────
// Returns the app data. When the database cannot be reached, returns this device's
// cached copy marked offline: true (never built-in or seed data) and saves stay blocked.
export async function loadData() {
  try {
    const { data, error } = await supabase
      .from('race_weeks')
      .select('data, updated_at')
      .eq('id', ROW_ID)
      .maybeSingle();

    if (error) throw error;

    cloudLoaded = true;
    if (!data) {
      // Row truly missing: start empty. The first real change creates it.
      lastKnownUpdatedAt = null;
      return normalize({ weeks: [] });
    }

    lastKnownUpdatedAt = data.updated_at;
    localSave(data.data); // keep local in sync
    markSynced();
    return normalize(data.data);
  } catch (err) {
    console.warn('Supabase unavailable, showing this device\'s cached copy (not saving):', err);
    const synced = lastSynced();
    const cached = localLoad();
    // Only show a copy that was synced from the cloud; otherwise show nothing rather than old data
    if (!synced || !cached) return { ...normalize({ weeks: [] }), offline: true, unavailable: true };
    return { ...normalize(cached), offline: true, syncedAt: synced };
  }
}

// ── Supabase save ──────────────────────────────────────────
// Returns one of:
//   { ok: true }
//   { ok: false, conflict: true }  — cloud has newer data from another device
//   { ok: false, error }           network/DB failure (kept locally)
//   { ok: false, offline: true }   the cloud was never loaded on this device, nothing written
export async function saveData(appData) {
  // Never write to the cloud before this device has loaded it (see cloudLoaded above).
  if (!cloudLoaded) return { ok: false, offline: true };
  const { offline, unavailable, syncedAt, ...clean } = appData;
  appData = clean;
  localSave(appData); // always keep a local copy no matter what
  const newTimestamp = new Date().toISOString();

  try {
    // Row confirmed missing when loaded: create it.
    if (lastKnownUpdatedAt == null) {
      const { error } = await supabase
        .from('race_weeks')
        .upsert({ id: ROW_ID, data: appData, updated_at: newTimestamp });
      if (error) { console.warn('Supabase save failed:', error); return { ok: false, error }; }
      lastKnownUpdatedAt = newTimestamp;
      markSynced();
      return { ok: true };
    }

    // Optimistic lock: only overwrite if the cloud copy is still the one we loaded.
    const { data: rows, error } = await supabase
      .from('race_weeks')
      .update({ data: appData, updated_at: newTimestamp })
      .eq('id', ROW_ID)
      .eq('updated_at', lastKnownUpdatedAt)
      .select('updated_at');

    if (error) { console.warn('Supabase save failed:', error); return { ok: false, error }; }

    if (rows && rows.length > 0) {
      lastKnownUpdatedAt = rows[0].updated_at;
      markSynced();
      return { ok: true };
    }

    // 0 rows matched — figure out whether the row vanished or was changed elsewhere.
    const { data: current } = await supabase
      .from('race_weeks')
      .select('updated_at')
      .eq('id', ROW_ID)
      .single();

    if (!current) {
      // Row disappeared — recreate it.
      const { error: upErr } = await supabase
        .from('race_weeks')
        .upsert({ id: ROW_ID, data: appData, updated_at: newTimestamp });
      if (upErr) { console.warn('Supabase save failed:', upErr); return { ok: false, error: upErr }; }
      lastKnownUpdatedAt = newTimestamp;
      markSynced();
      return { ok: true };
    }

    // Another device wrote a newer version after we loaded — refuse to clobber it.
    console.warn('Save conflict: cloud is newer than this device.');
    return { ok: false, conflict: true, serverUpdatedAt: current.updated_at };
  } catch (err) {
    console.warn('Supabase save failed, data kept locally:', err);
    return { ok: false, error: err };
  }
}

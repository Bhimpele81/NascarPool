import React, { useState, useEffect, useRef } from 'react';
import { loadData, saveData, emptyWeek } from './utils/storage';
import { newDriverNames } from './utils/drivers';
import { archiveSeasonData, DEFAULT_SEASON } from './utils/seasons';
import { calcWeeklyMoney } from './utils/scoring';
import Dashboard from './pages/Dashboard';
import RaceEntry from './pages/RaceEntry';
import History from './pages/History';
import Rules from './pages/Rules';
import DraftPicks from './pages/DraftPicks';
import Playoffs from './pages/Playoffs';
import './App.css';

export default function App() {
  const [page, setPage] = useState('dashboard');
  const [data, setData] = useState(null);
  const [editingWeekId, setEditingWeekId] = useState(null);
  // 'idle' | 'saving' | 'saved' | 'error' | 'conflict'
  const [saveStatus, setSaveStatus] = useState('idle');
  const isInitialLoad = useRef(true);
  const saveTimer = useRef(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;

  function reloadFromCloud() {
    return loadData().then(d => {
      isInitialLoad.current = true;   // a reload is not a user change, so do not save it
      setData({ ...d, weeks: recalcRunningTotals(d.weeks) });
      setSaveStatus(d.offline ? 'offline' : 'idle');
    });
  }

  useEffect(() => {
    reloadFromCloud();
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (!data) return;
    // Skip saving on the initial load — only save on user-driven changes
    if (isInitialLoad.current) {
      isInitialLoad.current = false;
      return;
    }
    // Debounce: avoid a network write on every keystroke.
    setSaveStatus('saving');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveData(data).then(res => {
        if (res.ok) setSaveStatus('saved');
        else if (res.offline) setSaveStatus('offline');
        else if (res.conflict) setSaveStatus('conflict');
        else setSaveStatus('error');
      });
    }, 700);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [data]);

  // When returning to this tab/device, pull the latest from the cloud — but
  // never while editing (race entry or playoffs), and never while a local
  // change is still being saved, so we don't wipe it with older cloud data.
  // Note: closing a window.prompt (the ESPN passcode) fires a focus event,
  // which is how Pull Current Standings once had its result overwritten.
  useEffect(() => {
    function onFocus() {
      if (document.visibilityState === 'hidden') return;
      if (pageRef.current === 'entry' || pageRef.current === 'playoffs') return;
      if (saveStatusRef.current === 'saving') return;
      reloadFromCloud();
    }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, []);

  function addWeek() {
    const week = emptyWeek();
    setData(prev => ({ ...prev, weeks: [...prev.weeks, week] }));
    setEditingWeekId(week.id);
    setPage('entry');
  }

  function editWeek(id) { setEditingWeekId(id); setPage('entry'); }

  function deleteWeek(id) {
    setData(prev => {
      const weeks = prev.weeks.filter(w => w.id !== id);
      return { ...prev, weeks: recalcRunningTotals(weeks) };
    });
  }

  function saveWeek(updatedWeek) {
    setData(prev => {
      const weeks = prev.weeks.map(w => w.id === updatedWeek.id ? updatedWeek : w);
      return { ...prev, weeks: recalcRunningTotals(weeks) };
    });
  }

  // Called after a successful ESPN Auto Update with the names ESPN returned.
  // Only names not already in the autocomplete are stored, so the list grows
  // by itself as new drivers race.
  function learnDrivers(espnNames) {
    setData(prev => {
      const known = prev.knownDrivers || [];
      const fresh = newDriverNames(espnNames, known);
      if (fresh.length === 0) return prev;
      return { ...prev, knownDrivers: [...known, ...fresh] };
    });
  }

  function savePlayoffs(playoffs) {
    setData(prev => ({ ...prev, playoffs }));
  }

  // Freeze the current season into data.seasons and start the next year with
  // an empty dashboard. The History tab shows archived seasons.
  function archiveSeason() {
    setData(prev => archiveSeasonData(prev));
    setPage('history');
  }

  const currentWeek = data?.weeks.find(w => w.id === editingWeekId);

  if (!data) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', flexDirection:'column', gap:16, background:'var(--navy)', color:'var(--text-muted)' }}>
      <div style={{ fontSize: 36 }}>🏁</div>
      <div style={{ fontWeight: 600 }}>Loading NASCAR Pool...</div>
    </div>
  );

  // Offline with no trusted copy on this device: say so instead of showing old data
  if (data.unavailable) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', flexDirection:'column', gap:12, background:'var(--navy)', color:'var(--text-muted)', textAlign:'center', padding:24 }}>
      <div style={{ fontSize: 36 }}>🏁</div>
      <div style={{ fontWeight: 700, fontSize: 22, color: 'var(--text)' }}>See you in February</div>
      <div style={{ fontSize: 13, maxWidth: 380 }}>The NASCAR Pool can't reach its database right now. Check back soon, or make sure the Supabase project is active.</div>
      <button className="btn btn-secondary" style={{ marginTop: 8 }} onClick={reloadFromCloud}>Try again</button>
    </div>
  );

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-inner">
         <div className="header-brand" onClick={() => setPage('dashboard')} style={{ cursor: 'pointer' }}>
  <img src="/logo.webp" alt="NASCAR" style={{ height: 36, objectFit: 'contain' }} />
  <span className="brand-title">NASCAR Pool</span>
  <span className="brand-sub">Bill vs Don · {data.season || DEFAULT_SEASON}</span>
</div>
          <div style={{ display:'flex', alignItems:'center', gap:12 }}>
            {saveStatus === 'saving' && <span style={{ fontSize:11, color:'var(--text-muted)' }}>Saving...</span>}
            {saveStatus === 'saved'  && <span style={{ fontSize:11, color:'var(--green)' }}>Saved ✓</span>}
            {saveStatus === 'offline' && <span style={{ fontSize:11, color:'var(--red)', fontWeight:700 }} title="Showing this device's last synced copy. Nothing is saved until the database is reachable.">Offline: showing data from {data.syncedAt ? new Date(data.syncedAt).toLocaleDateString() : 'last sync'}</span>}
            {saveStatus === 'error'  && <span style={{ fontSize:11, color:'var(--red)', fontWeight:700 }}>Save failed — check connection</span>}
            <nav className="header-nav">
              <button className={page==='dashboard' ? 'nav-btn active' : 'nav-btn'} onClick={() => setPage('dashboard')}>Dashboard</button>
              <button className={page==='history'   ? 'nav-btn active' : 'nav-btn'} onClick={() => setPage('history')}>History</button>
              <button className={page==='picks'     ? 'nav-btn active' : 'nav-btn'} onClick={() => setPage('picks')}>Draft Picks</button>
              <button className={page==='playoffs'  ? 'nav-btn active' : 'nav-btn'} onClick={() => setPage('playoffs')}>Playoffs</button>
              <button className={page==='rules'     ? 'nav-btn active' : 'nav-btn'} onClick={() => setPage('rules')}>Rules</button>
              <a href="https://ncaabowlpool.onrender.com/" target="_blank" rel="noopener noreferrer" className="nav-btn" style={{textDecoration:'none'}}>Bowl Pool</a>
              <a href="https://pgagolfpool.onrender.com/" target="_blank" rel="noopener noreferrer" className="nav-btn" style={{textDecoration:'none'}}>PGA Pool</a>
            </nav>
          </div>
        </div>
      </header>
      <main className="app-main">
        {saveStatus === 'conflict' && (
          <div style={{
            margin: '0 0 14px 0', padding: '12px 16px', borderRadius: 8,
            background: 'rgba(220,53,69,0.12)', border: '1px solid var(--red)',
            display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap'
          }}>
            <span style={{ fontWeight: 700, color: 'var(--red)' }}>⚠ This was updated on another device.</span>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Your changes here were not saved, to avoid overwriting the newer version. Reload the latest, then re-apply your edits.
            </span>
            <button className="btn btn-secondary" style={{ marginLeft: 'auto' }} onClick={reloadFromCloud}>
              Reload latest
            </button>
          </div>
        )}
        {page==='dashboard' && <Dashboard weeks={data.weeks} season={data.season || DEFAULT_SEASON} onAddWeek={addWeek} onEditWeek={editWeek} onDeleteWeek={deleteWeek} />}
        {page==='entry' && currentWeek && <RaceEntry week={currentWeek} onSave={saveWeek} onBack={() => setPage('dashboard')} saveStatus={saveStatus} knownDrivers={data.knownDrivers || []} onDriversLearned={learnDrivers} />}
        {page==='history' && <History weeks={data.weeks} playoffs={data.playoffs} season={data.season || DEFAULT_SEASON} seasons={data.seasons || {}} onEditWeek={editWeek} onArchiveSeason={archiveSeason} />}
        {page==='rules' && <Rules />}
        {page==='picks' && <DraftPicks weeks={data.weeks} />}
        {page==='playoffs' && <Playoffs weeks={data.weeks} playoffs={data.playoffs} onSave={savePlayoffs} />}
      </main>
    </div>
  );
}

// Order races by race date so the race number, running totals, streak
// bonuses, and History charts all follow the calendar rather than the order
// the races were created in the app. Races with no date yet stay at the end.
function sortWeeksByDate(weeks) {
  return [...weeks].sort((a, b) => {
    if (!a.raceDate && !b.raceDate) return 0;
    if (!a.raceDate) return 1;
    if (!b.raceDate) return -1;
    return a.raceDate < b.raceDate ? -1 : a.raceDate > b.raceDate ? 1 : 0;
  });
}

function recalcRunningTotals(weeks) {
  let running = 0;
  let billStreak = 0, donStreak = 0;
  return sortWeeksByDate(weeks).map(w => {
    const hasFills = w.billDrivers && w.billDrivers.some(d => d.finish);
    if (!hasFills) return { ...w, runningTotal: running };
    const billHasWinner = w.billDrivers.some(d => parseInt(d.finish,10) === 1);
    const donHasWinner  = w.donDrivers.some(d => parseInt(d.finish,10) === 1);
    if (billHasWinner)     { billStreak++; donStreak = 0; }
    else if (donHasWinner) { donStreak++;  billStreak = 0; }
    else                   { billStreak = 0; donStreak = 0; }
    const result = calcWeeklyMoney(w.billDrivers, w.donDrivers, w.manualBonus||0, billStreak, donStreak);
    running = running + (result.billNet || 0);
    // Store streak info on the week so RaceEntry can display it
    return { ...w, result, runningTotal: running, billStreakLen: billStreak, donStreakLen: donStreak };
  });
}

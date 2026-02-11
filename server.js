const express = require('express');
const path = require('path');
const fs = require('fs');
const app = express();
const PORT = process.env.PORT || 3000;

// Lexicon API on Raspberry Pi (only available locally)
const LEXICON_API = process.env.LEXICON_API || 'http://192.168.1.111:7890';
const SNAPSHOT_PATH = path.join(__dirname, 'public', 'lexicon-snapshot.json');

// Cached state for when Pi is unreachable
let cachedState = null;
try {
  cachedState = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  console.log(`Loaded snapshot: Gen ${cachedState.generation}`);
} catch (e) {
  console.log('No snapshot file found');
}

// Fetch lexicon state (live or cached)
async function fetchLexicon() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const resp = await fetch(`${LEXICON_API}/api/state`, { signal: controller.signal });
    clearTimeout(timeout);
    const data = await resp.json();
    cachedState = data; // update cache
    return data;
  } catch (e) {
    return cachedState; // fall back to snapshot
  }
}

// Snapshot cache
let snapshots = [];
let lastSnapshot = null;

async function takeSnapshot() {
  const state = await fetchLexicon();
  if (!state) return;
  
  const words = state.words || {};
  const wordList = typeof words === 'object' && !Array.isArray(words)
    ? Object.entries(words).map(([w, info]) => ({
        word: w,
        meaning: info.meaning || '?',
        fitness: info.fitness || 0
      }))
    : [];
  
  const snapshot = {
    gen: state.generation,
    time: Date.now(),
    living: wordList.length,
    totalExtinct: state.stats?.total_extinct || 0,
    totalCompounds: state.stats?.total_compounds || 0,
    totalShifts: state.stats?.total_shifts || 0,
    totalGenerated: state.stats?.total_generated || 0,
    avgFitness: wordList.reduce((s, w) => s + w.fitness, 0) / (wordList.length || 1),
    maxFitness: Math.max(...wordList.map(w => w.fitness), 0),
    minFitness: Math.min(...wordList.map(w => w.fitness), 1),
    words: wordList
  };
  
  snapshots.push(snapshot);
  if (snapshots.length > 200) snapshots = snapshots.slice(-200);
  lastSnapshot = snapshot;
}

// Take snapshot every 30 seconds
setInterval(takeSnapshot, 30000);
takeSnapshot();

// API routes
app.get('/api/state', async (req, res) => {
  const state = await fetchLexicon();
  if (!state) return res.json({ error: 'Lexicon unreachable' });
  res.json(state);
});

app.get('/api/snapshots', (req, res) => {
  res.json(snapshots);
});

app.get('/api/evolve', async (req, res) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const resp = await fetch(`${LEXICON_API}/api/evolve`, { signal: controller.signal });
    clearTimeout(timeout);
    const data = await resp.json();
    // Take snapshot after evolution
    setTimeout(takeSnapshot, 500);
    res.json(data);
  } catch (e) {
    res.json({ error: 'Lexicon offline — evolution unavailable in static mode', offline: true });
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`Lexicon Metabolism running on port ${PORT}`);
});

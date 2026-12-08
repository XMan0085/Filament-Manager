import express from 'express';
import cors from 'cors';
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = resolve(__dirname, 'filament.db');
const db = new DatabaseSync(dbPath);

const app = express();
app.use(cors());
app.use(express.json());

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS spools (
    id TEXT PRIMARY KEY,
    brand TEXT NOT NULL,
    material TEXT NOT NULL,
    name TEXT,
    colorHex TEXT,
    initialWeightG INTEGER,
    remainingWeightG INTEGER,
    nozzleTemp TEXT,
    bedTemp TEXT,
    unsealedDate TEXT,
    notes TEXT
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS print_jobs (
    id TEXT PRIMARY KEY,
    spoolId TEXT NOT NULL,
    spoolName TEXT,
    printName TEXT NOT NULL,
    weightUsedG REAL NOT NULL,
    printTime TEXT,
    date TEXT NOT NULL,
    notes TEXT
  )
`);

const columnNames = db.prepare('PRAGMA table_info(spools)').all().map(column => column.name);
if (!columnNames.includes('location')) {
  db.exec('ALTER TABLE spools ADD COLUMN location TEXT');
}

// Inject Sample Data if empty
const countStmt = db.prepare('SELECT COUNT(*) as count FROM spools');
if (countStmt.get().count === 0) {
  const insertStmt = db.prepare(`
    INSERT INTO spools (id, brand, material, name, colorHex, initialWeightG, remainingWeightG, nozzleTemp, bedTemp, unsealedDate, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  const sampleData = [
    ['spool-1', 'Bambu Lab', 'PLA Basic', 'Jade White', '#FFFFFF', 1000, 750, '220', '60', '2026-08-01', 'Standard white, prints well.'],
    ['spool-2', 'Polymaker', 'PolyLite PETG', 'Teal', '#00B0F0', 1000, 420, '235', '70', '2026-07-15', 'Good for mechanical parts.'],
    ['spool-3', 'eSUN', 'ABS+', 'Fire Engine Red', '#FF0000', 1000, 950, '250', '100', '2026-08-03', 'Requires enclosure.'],
    ['spool-4', 'Overture', 'TPU 95A', 'Ninja Black', '#000000', 1000, 1000, '225', '50', '2026-08-04', 'Flexible. Dry before use.'],
    ['spool-5', 'Bambu Lab', 'PLA-CF', 'Carbon Black', '#475569', 1000, 120, '230', '60', '2026-06-10', 'Abrasive! Use hardened steel nozzle.'],
    ['spool-6', 'Bambu Lab', 'PLA Basic', 'Grey Spool (Empty)', '#757575', 1000, 0, '220', '60', '2026-05-12', 'Fully used spool.'],
    ['spool-7', 'Creality', 'PETG', 'Red Spool (Empty)', '#FF1744', 1000, 0, '240', '70', '2026-06-01', 'Fully used PETG spool.']
  ];

  db.exec('BEGIN TRANSACTION');
  for (const spool of sampleData) {
    insertStmt.run(...spool);
  }
  db.exec('COMMIT');
  console.log('Sample data injected.');
}

// --- API Endpoints ---

// Get all spools
app.get('/api/spools', (req, res) => {
  const stmt = db.prepare('SELECT * FROM spools');
  const spools = stmt.all().map(spool => ({
    ...spool,
    initialWeightG: Number(spool.initialWeightG) || 0,
    remainingWeightG: Number(spool.remainingWeightG) || 0
  }));
  res.json(spools);
});

// Add or update a spool
app.post('/api/spools', (req, res) => {
  const spool = req.body;
  const brand = typeof spool.brand === 'string' ? spool.brand.trim() : '';
  const material = typeof spool.material === 'string' ? spool.material.trim() : '';
  const initialWeight = spool.initialWeightG === null || spool.initialWeightG === undefined
    ? 1000
    : Number(spool.initialWeightG);
  const remainingWeight = spool.remainingWeightG === null || spool.remainingWeightG === undefined
    ? initialWeight
    : Number(spool.remainingWeightG);

  if (!brand || !material) {
    return res.status(400).json({ error: 'Brand and material are required' });
  }
  if (!Number.isFinite(initialWeight) || initialWeight < 0 ||
      !Number.isFinite(remainingWeight) || remainingWeight < 0) {
    return res.status(400).json({ error: 'Weights must be valid non-negative numbers' });
  }
  if (remainingWeight > initialWeight) {
    return res.status(400).json({ error: 'Remaining weight cannot exceed initial weight' });
  }

  if (!spool.id) {
    spool.id = Date.now().toString() + Math.random().toString(36).substring(2, 9);
  }

  const stmt = db.prepare(`
    INSERT INTO spools (id, brand, material, name, colorHex, initialWeightG, remainingWeightG, nozzleTemp, bedTemp, unsealedDate, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      brand = excluded.brand,
      material = excluded.material,
      name = excluded.name,
      colorHex = excluded.colorHex,
      initialWeightG = excluded.initialWeightG,
      remainingWeightG = excluded.remainingWeightG,
      nozzleTemp = excluded.nozzleTemp,
      bedTemp = excluded.bedTemp,
      unsealedDate = excluded.unsealedDate,
      notes = excluded.notes
  `);

  try {
    stmt.run(
      spool.id,
      brand,
      material,
      spool.name || '',
      spool.colorHex || '#000000',
      initialWeight,
      remainingWeight,
      spool.nozzleTemp || '',
      spool.bedTemp || '',
      spool.unsealedDate || '',
      spool.notes || ''
    );
    res.json({ success: true, id: spool.id });
  } catch (error) {
    console.error('Error saving spool:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete a spool
app.delete('/api/spools/:id', (req, res) => {
  const stmt = db.prepare('DELETE FROM spools WHERE id = ?');
  stmt.run(req.params.id);
  res.json({ success: true });
});

// Deduct weight from multiple spools (Log Print Job replacement)
app.post('/api/spools/deduct', (req, res) => {
  const { deductions, printName, printTime, date, notes } = req.body;

  if (!deductions || !Array.isArray(deductions) || deductions.length === 0) {
    return res.status(400).json({ error: 'Invalid deductions array' });
  }
  if (typeof printName !== 'string' || !printName.trim()) {
    return res.status(400).json({ error: 'Print job name is required' });
  }

  const normalized = [];
  for (const deduction of deductions) {
    const weightUsed = Number(deduction.weightUsed);
    if (!deduction.id || !Number.isFinite(weightUsed) || weightUsed <= 0) {
      return res.status(400).json({ error: 'Each deduction requires a spool ID and positive weight' });
    }
    normalized.push({ id: deduction.id, weightUsed });
  }

  // Use a transaction for atomic updates
  db.exec('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare('UPDATE spools SET remainingWeightG = MAX(0, remainingWeightG - ?) WHERE id = ?');
    const spoolStmt = db.prepare('SELECT * FROM spools WHERE id = ?');
    const insertJob = db.prepare(`
      INSERT INTO print_jobs (id, spoolId, spoolName, printName, weightUsedG, printTime, date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const deduction of normalized) {
      const spool = spoolStmt.get(deduction.id);
      if (!spool) {
        throw new Error(`Spool not found: ${deduction.id}`);
      }
      if (deduction.weightUsed > Number(spool.remainingWeightG)) {
        throw new Error(`Weight used exceeds remaining filament for ${spool.brand} ${spool.material}`);
      }
      stmt.run(deduction.weightUsed, deduction.id);
      insertJob.run(
        `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        spool.id,
        `${spool.brand} ${spool.material}${spool.name ? ` - ${spool.name}` : ''}`,
        printName.trim(),
        deduction.weightUsed,
        typeof printTime === 'string' ? printTime.trim() : '',
        typeof date === 'string' && date ? date : new Date().toISOString().slice(0, 10),
        typeof notes === 'string' ? notes.trim() : ''
      );
    }
    db.exec('COMMIT');
    res.json({ success: true });
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error deducting weights:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get unique filter values
app.get('/api/filters', (req, res) => {
  const brands = db.prepare("SELECT DISTINCT brand FROM spools WHERE brand IS NOT NULL AND brand != ''").all().map(r => r.brand);
  const materials = db.prepare("SELECT DISTINCT material FROM spools WHERE material IS NOT NULL AND material != ''").all().map(r => r.material);
  res.json({ brands, materials });
});

app.get('/api/print-jobs', (req, res) => {
  const jobs = db.prepare('SELECT * FROM print_jobs ORDER BY date DESC, rowid DESC').all();
  res.json(jobs);
});

app.delete('/api/print-jobs/:id', (req, res) => {
  const job = db.prepare('SELECT * FROM print_jobs WHERE id = ?').get(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Print job not found' });
  }

  db.exec('BEGIN TRANSACTION');
  try {
    db.prepare('UPDATE spools SET remainingWeightG = MIN(initialWeightG, remainingWeightG + ?) WHERE id = ?')
      .run(Number(job.weightUsedG), job.spoolId);
    db.prepare('DELETE FROM print_jobs WHERE id = ?').run(req.params.id);
    db.exec('COMMIT');
    res.json({ success: true });
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error deleting print job:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, spools: countStmt.get().count });
});

const PORT = 3001;
app.listen(PORT, () => {
  console.log(`Filament Manager API running on http://localhost:${PORT}`);
});

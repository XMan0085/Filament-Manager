const API_BASE = 'http://localhost:3001/api';

export class StorageManager {
  static async getSpools() {
    try {
      const res = await fetch(`${API_BASE}/spools`);
      if (!res.ok) throw new Error('Failed to fetch spools');
      return await res.json();
    } catch (e) {
      console.error('Error loading spools from API', e);
      return [];
    }
  }

  static async addSpool(spool) {
    try {
      const res = await fetch(`${API_BASE}/spools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(spool)
      });
      if (!res.ok) throw new Error('Failed to save spool');
      return await res.json(); // returns { success, id }
    } catch (e) {
      console.error('Error saving spool via API', e);
      return null;
    }
  }

  static async updateSpool(updatedSpool) {
    return this.addSpool(updatedSpool); // Backend handles upsert
  }

  static async deleteSpool(spoolId) {
    try {
      const res = await fetch(`${API_BASE}/spools/${spoolId}`, { method: 'DELETE' });
      return res.ok;
    } catch (e) {
      console.error('Error deleting spool', e);
      return false;
    }
  }

  static async deductWeights(deductions, metadata = {}) {
    try {
      const res = await fetch(`${API_BASE}/spools/deduct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deductions, ...metadata })
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to log print job');
      }
      return await res.json();
    } catch (e) {
      console.error('Error deducting weights', e);
      return false;
    }
  }

  static async getFilters() {
    try {
      const res = await fetch(`${API_BASE}/filters`);
      if (!res.ok) throw new Error('Failed to fetch filters');
      return await res.json();
    } catch (e) {
      console.error('Error loading filters from API', e);
      return { brands: [], materials: [] };
    }
  }

  static async getPrintJobs() {
    try {
      const res = await fetch(`${API_BASE}/print-jobs`);
      if (!res.ok) throw new Error('Failed to fetch print history');
      return await res.json();
    } catch (e) {
      console.error('Error loading print history', e);
      return [];
    }
  }

  static async deletePrintJob(jobId) {
    try {
      const res = await fetch(`${API_BASE}/print-jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE'
      });
      return res.ok;
    } catch (e) {
      console.error('Error deleting print job', e);
      return false;
    }
  }
}

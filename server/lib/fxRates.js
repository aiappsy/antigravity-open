const FX_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RATES = Object.freeze({
  USD: 1,
  EUR: 0.92,
  NOK: 10.8,
});

let cached = {
  rates: { ...DEFAULT_RATES },
  source: 'fallback',
  updatedAt: null,
  fetchedAtMs: 0,
};

let inflight = null;

function parseFxPayload(json) {
  const rates = json?.rates;
  if (!rates || typeof rates !== 'object') return null;
  const eur = Number(rates.EUR);
  const nok = Number(rates.NOK);
  if (!Number.isFinite(eur) || eur <= 0 || !Number.isFinite(nok) || nok <= 0) {
    return null;
  }
  return {
    USD: 1,
    EUR: Number(eur.toFixed(4)),
    NOK: Number(nok.toFixed(4)),
  };
}

async function refreshFxRates(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return getCachedFxRates();
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const res = await fetchImpl('https://open.er-api.com/v6/latest/USD', {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return getCachedFxRates();
      const json = await res.json();
      const parsed = parseFxPayload(json);
      if (parsed) {
        cached = {
          rates: parsed,
          source: 'live',
          updatedAt: new Date().toISOString(),
          fetchedAtMs: Date.now(),
        };
      }
    } catch {
      // Keep fallback or last known good rates when offline
    } finally {
      inflight = null;
    }
    return getCachedFxRates();
  })();

  return inflight;
}

function getCachedFxRates() {
  return {
    rates: { ...cached.rates },
    source: cached.source,
    updatedAt: cached.updatedAt,
  };
}

async function getFxRates(fetchImpl = globalThis.fetch) {
  if (Date.now() - cached.fetchedAtMs < FX_TTL_MS && cached.source === 'live') {
    return getCachedFxRates();
  }
  return refreshFxRates(fetchImpl);
}

function resetFxCache() {
  cached = {
    rates: { ...DEFAULT_RATES },
    source: 'fallback',
    updatedAt: null,
    fetchedAtMs: 0,
  };
  inflight = null;
}

module.exports = {
  DEFAULT_RATES,
  parseFxPayload,
  getCachedFxRates,
  getFxRates,
  refreshFxRates,
  resetFxCache,
};

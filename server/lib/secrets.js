const SECRET_FIELDS = ['openRouterApiKey', 'tregToken'];

let activeBackend = null;

function configureSecretBackend(backend) {
  if (
    backend &&
    typeof backend.isAvailable === 'function' &&
    typeof backend.encrypt === 'function' &&
    typeof backend.decrypt === 'function'
  ) {
    activeBackend = backend;
  } else {
    activeBackend = null;
  }
}

function isEncryptionAvailable() {
  try {
    return Boolean(activeBackend && activeBackend.isAvailable());
  } catch {
    return false;
  }
}

function getSecretStorageMode() {
  return isEncryptionAvailable() ? 'safeStorage' : 'plaintext';
}

function isEncryptedBlob(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    value.__enc === 'safeStorage' &&
    typeof value.data === 'string'
  );
}

function encryptSecret(value) {
  if (typeof value !== 'string' || !value) return value || '';
  if (!isEncryptionAvailable()) return value;
  const buf = activeBackend.encrypt(value);
  return {
    __enc: 'safeStorage',
    data: Buffer.from(buf).toString('base64'),
  };
}

function decryptSecret(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (isEncryptedBlob(value)) {
    if (!isEncryptionAvailable()) {
      console.warn('[secrets] Encrypted secret present in store.json, but safeStorage is unavailable in this mode (web/CLI).');
      return '';
    }
    try {
      return String(activeBackend.decrypt(Buffer.from(value.data, 'base64')) || '');
    } catch (err) {
      console.warn('[secrets] Failed to decrypt safeStorage secret:', err?.message || err);
      return '';
    }
  }
  return '';
}

function encryptStoreSecrets(data, existingRawSettings = null) {
  if (!data || typeof data !== 'object' || !data.settings) return data;
  const nextSettings = { ...data.settings };
  for (const field of SECRET_FIELDS) {
    if (nextSettings[field]) {
      nextSettings[field] = encryptSecret(nextSettings[field]);
    } else if (
      existingRawSettings &&
      isEncryptedBlob(existingRawSettings[field]) &&
      !isEncryptionAvailable()
    ) {
      // Never wipe an existing Electron-encrypted secret when saving from plain web/CLI mode
      nextSettings[field] = existingRawSettings[field];
    }
  }
  return { ...data, settings: nextSettings };
}

function decryptStoreSecrets(data) {
  if (!data || typeof data !== 'object' || !data.settings) return data;
  const nextSettings = { ...data.settings };
  for (const field of SECRET_FIELDS) {
    if (nextSettings[field] !== undefined) {
      nextSettings[field] = decryptSecret(nextSettings[field]);
    }
  }
  return { ...data, settings: nextSettings };
}

module.exports = {
  SECRET_FIELDS,
  configureSecretBackend,
  isEncryptionAvailable,
  getSecretStorageMode,
  isEncryptedBlob,
  encryptSecret,
  decryptSecret,
  encryptStoreSecrets,
  decryptStoreSecrets,
};

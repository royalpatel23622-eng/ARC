import crypto from 'node:crypto';

if (typeof window !== 'undefined') {
  throw new Error('token-crypto cannot be imported in client/browser code.');
}

const AES_ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12; // 96-bit IV
const TAG_BYTE_LENGTH = 16; // 128-bit GCM auth tag
const KEY_BYTE_LENGTH = 32; // 256-bit AES key

export interface IntegrationKeyring {
  currentVersion: number;
  keys: Map<number, Buffer>;
}

export interface EncryptedTokenEnvelope {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export interface TokenAadContext {
  userId: string;
  connectionId: string;
}

export function parseEncryptionKeyMaterial(raw: string, label: string): Buffer {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    throw new Error(`${label} is missing.`);
  }

  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    buf = Buffer.from(trimmed, 'hex');
  } else {
    buf = Buffer.from(trimmed, 'base64');
  }

  if (buf.length !== KEY_BYTE_LENGTH) {
    throw new Error(
      `${label} must decode to exactly 32 bytes (256 bits via 64 hex chars or base64).`
    );
  }
  return buf;
}

export function loadIntegrationKeyringFromEnv(
  env: NodeJS.ProcessEnv = process.env
): IntegrationKeyring {
  const rawActiveKey = env.ARC_INTEGRATION_ENCRYPTION_KEY?.trim() || '';
  if (!rawActiveKey) {
    throw new Error(
      'ARC_INTEGRATION_ENCRYPTION_KEY is not configured. Refusing to store OAuth tokens without encryption.'
    );
  }

  const rawVersion = env.ARC_INTEGRATION_ENCRYPTION_KEY_VERSION?.trim() || '1';
  const currentVersion = Number(rawVersion);
  if (!Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new Error('ARC_INTEGRATION_ENCRYPTION_KEY_VERSION must be a positive integer.');
  }

  const keys = new Map<number, Buffer>();
  keys.set(
    currentVersion,
    parseEncryptionKeyMaterial(rawActiveKey, 'ARC_INTEGRATION_ENCRYPTION_KEY')
  );

  const rawPrev = env.ARC_INTEGRATION_PREVIOUS_KEYS?.trim();
  if (rawPrev) {
    let parsedPrev: unknown;
    try {
      parsedPrev = JSON.parse(rawPrev);
    } catch {
      throw new Error('ARC_INTEGRATION_PREVIOUS_KEYS must be valid JSON mapping version numbers to keys.');
    }
    if (!parsedPrev || typeof parsedPrev !== 'object' || Array.isArray(parsedPrev)) {
      throw new Error('ARC_INTEGRATION_PREVIOUS_KEYS must be a JSON object mapping version numbers to keys.');
    }

    for (const [verStr, keyVal] of Object.entries(parsedPrev as Record<string, unknown>)) {
      const ver = Number(verStr);
      if (!Number.isInteger(ver) || ver < 1) {
        throw new Error(`Invalid key version "${verStr}" in ARC_INTEGRATION_PREVIOUS_KEYS.`);
      }
      if (typeof keyVal !== 'string') {
        throw new Error(`Key for version ${verStr} in ARC_INTEGRATION_PREVIOUS_KEYS must be a string.`);
      }
      if (ver !== currentVersion) {
        keys.set(ver, parseEncryptionKeyMaterial(keyVal, `ARC_INTEGRATION_PREVIOUS_KEYS[${verStr}]`));
      }
    }
  }

  return { currentVersion, keys };
}

export function buildTokenAad(context: TokenAadContext & { keyVersion: number }): Buffer {
  if (!context.userId.trim() || !context.connectionId.trim()) {
    throw new Error('Token encryption requires non-empty userId and connectionId.');
  }
  return Buffer.from(
    `arc:google-oauth-secret:v${context.keyVersion}:u=${context.userId}:c=${context.connectionId}`,
    'utf8'
  );
}

export function encryptRefreshToken(
  plaintextRefreshToken: string,
  context: TokenAadContext,
  keyring: IntegrationKeyring = loadIntegrationKeyringFromEnv()
): EncryptedTokenEnvelope {
  if (!plaintextRefreshToken || !plaintextRefreshToken.trim()) {
    throw new Error('Cannot encrypt an empty refresh token.');
  }

  const activeKey = keyring.keys.get(keyring.currentVersion);
  if (!activeKey) {
    throw new Error(`Active encryption key version ${keyring.currentVersion} is missing from keyring.`);
  }

  const iv = crypto.randomBytes(IV_BYTE_LENGTH);
  const aad = buildTokenAad({ ...context, keyVersion: keyring.currentVersion });
  const cipher = crypto.createCipheriv(AES_ALGORITHM, activeKey, iv, {
    authTagLength: TAG_BYTE_LENGTH,
  });
  cipher.setAAD(aad);

  const encrypted = Buffer.concat([
    cipher.update(plaintextRefreshToken, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  if (authTag.length !== TAG_BYTE_LENGTH) {
    throw new Error('Unexpected GCM authentication tag length.');
  }

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: keyring.currentVersion,
  };
}

export function decryptRefreshToken(
  envelope: EncryptedTokenEnvelope,
  context: TokenAadContext,
  keyring: IntegrationKeyring = loadIntegrationKeyringFromEnv()
): string {
  const key = keyring.keys.get(envelope.keyVersion);
  if (!key) {
    throw new Error(
      `No encryption key configured for keyVersion ${envelope.keyVersion}. Configure ARC_INTEGRATION_PREVIOUS_KEYS to decrypt legacy tokens.`
    );
  }

  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  if (iv.length !== IV_BYTE_LENGTH) {
    throw new Error('Invalid encrypted secret IV length.');
  }
  if (authTag.length !== TAG_BYTE_LENGTH) {
    throw new Error('Invalid encrypted secret authentication tag length.');
  }

  const aad = buildTokenAad({ ...context, keyVersion: envelope.keyVersion });
  const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: TAG_BYTE_LENGTH,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function rotateEncryptedToken(
  envelope: EncryptedTokenEnvelope,
  context: TokenAadContext,
  keyring: IntegrationKeyring = loadIntegrationKeyringFromEnv()
): EncryptedTokenEnvelope {
  const plaintext = decryptRefreshToken(envelope, context, keyring);
  return encryptRefreshToken(plaintext, context, keyring);
}

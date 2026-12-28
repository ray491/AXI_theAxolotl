export type Language = 'de' | 'nl';

export const LOCALES: Record<Language, string> = {
  de: 'de-DE',
  nl: 'nl-NL',
};

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

function parsePositiveInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(clean(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getConfig() {
  const openaiKey = clean(process.env.OPENAI_API_KEY);
  const openaiBaseUrl =
    clean(process.env.OPENAI_BASE_URL) ||
    clean(process.env.OPENAI_API_BASE_URL) ||
    'https://api.openai.com/v1';
  const openaiModel = clean(process.env.OPENAI_MODEL) || 'gpt-4o-mini';

  const azureKey = clean(process.env.AZURE_SPEECH_KEY);
  const azureRegion = clean(process.env.AZURE_SPEECH_REGION).toLowerCase();
  const voiceDe = clean(process.env.AZURE_VOICE_DE) || 'de-DE-KatjaNeural';
  const voiceNl = clean(process.env.AZURE_VOICE_NL) || 'nl-NL-FennaNeural';

  const accessCode = clean(process.env.AXI_ACCESS_CODE);

  return {
    access: { code: accessCode },
    openai: {
      apiKey: openaiKey,
      baseUrl: openaiBaseUrl,
      model: openaiModel,
    },
    azure: {
      key: azureKey,
      region: azureRegion,
      voiceDe,
      voiceNl,
    },
  };
}

export function getConfigStatus() {
  const config = getConfig();
  const accessMissing = config.access.code ? [] : ['AXI_ACCESS_CODE'];
  const openaiMissing: string[] = [];
  const azureMissing: string[] = [];

  if (!config.openai.apiKey) openaiMissing.push('OPENAI_API_KEY');
  if (!config.azure.key) azureMissing.push('AZURE_SPEECH_KEY');
  if (!config.azure.region) azureMissing.push('AZURE_SPEECH_REGION');

  return {
    access: { configured: accessMissing.length === 0, missing: accessMissing },
    openai: { configured: openaiMissing.length === 0, missing: openaiMissing },
    azure: { configured: azureMissing.length === 0, missing: azureMissing },
  };
}

export function getRateLimitSettings() {
  const windowSeconds = parsePositiveInt(
    process.env.AXI_RATE_LIMIT_WINDOW_SECONDS,
    600,
    1,
    86_400,
  );
  const max = parsePositiveInt(
    process.env.AXI_RATE_LIMIT_MAX,
    60,
    1,
    1_000_000,
  );

  return { max, windowSeconds, windowMs: windowSeconds * 1000 };
}

export function getTrustProxy(): boolean | number | string | undefined {
  const value = clean(process.env.TRUST_PROXY).toLowerCase();
  if (!value || value === 'false') return undefined;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number.parseInt(value, 10);
  return value;
}

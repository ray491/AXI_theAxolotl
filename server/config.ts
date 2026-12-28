export type Language = 'de' | 'nl';

export const LOCALES: Record<Language, string> = {
  de: 'de-DE',
  nl: 'nl-NL',
};

function clean(value: string | undefined): string {
  return (value ?? '').trim();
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

  return {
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
  const openaiMissing: string[] = [];
  const azureMissing: string[] = [];

  if (!config.openai.apiKey) openaiMissing.push('OPENAI_API_KEY');
  if (!config.azure.key) azureMissing.push('AZURE_SPEECH_KEY');
  if (!config.azure.region) azureMissing.push('AZURE_SPEECH_REGION');

  return {
    openai: { configured: openaiMissing.length === 0, missing: openaiMissing },
    azure: { configured: azureMissing.length === 0, missing: azureMissing },
  };
}

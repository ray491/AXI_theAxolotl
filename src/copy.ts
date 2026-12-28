import type { Language, Phase } from './types';

export interface Copy {
  meta: { title: string };
  tagline: string;
  languageLabel: string;
  languages: Record<Language, string>;
  status: Record<Phase, string>;
  scene: {
    ariaLabel: string;
    loading: string;
    loadError: string;
    retry: string;
    credit: string;
    listeningCaption: string;
    greeting: string;
    lockedCaption: string;
  };
  conversation: {
    clear: string;
    you: string;
  };
  mic: {
    hold: string;
    requesting: string;
    recording: string;
    transcribing: string;
    thinking: string;
    speaking: string;
    stop: string;
    hint: string;
    locked: string;
    lockedHint: string;
  };
  debug: {
    label: string;
    placeholder: string;
    send: string;
    hint: string;
  };
  settings: {
    open: string;
    close: string;
    eyebrow: string;
    title: string;
    accessTitle: string;
    accessLabel: string;
    accessPlaceholder: string;
    accessHint: string;
    accessSave: string;
    accessChecking: string;
    accessActive: string;
    accessClear: string;
    accessServiceLabel: string;
    languageTitle: string;
    languageHint: string;
    conversationTitle: string;
    conversationNote: string;
    conversationEmpty: string;
    connectionTitle: string;
    openaiLabel: string;
    sttLabel: string;
    ttsLabel: string;
    readyLabel: string;
    missingServiceLabel: string;
    unavailableLabel: string;
    checkingLabel: string;
    setupTitle: string;
    setupBody: string;
    sttUnsupportedTitle: string;
    sttUnsupportedBody: string;
    offlineTitle: string;
    offlineBody: string;
    missingVarsLabel: string;
    allReadyLabel: string;
    aboutTitle: string;
    aboutBody: string;
    privacy: string;
  };
  errors: Record<string, string>;
}

export const COPY: Record<Language, Copy> = {
  de: {
    meta: { title: 'Axi — Dein Axolotl zu Hause' },
    tagline: 'Dein kleiner Axolotl zu Hause.',
    languageLabel: 'Sprache',
    languages: { de: 'Deutsch', nl: 'Nederlands' },
    status: {
      idle: 'Bereit',
      requesting_mic: 'Mikrofon öffnet sich',
      recording: 'Axi hört zu',
      transcribing: 'Sprache wird erkannt',
      thinking: 'Axi denkt nach',
      speaking: 'Axi spricht',
      error: 'Etwas ging schief',
    },
    scene: {
      ariaLabel: 'Axi, der 3D-Axolotl, in seinem Cottage',
      loading: 'Axi wird geweckt',
      loadError: 'Axi konnte nicht geladen werden.',
      retry: 'Noch einmal versuchen',
      credit: 'Axolotl: Polygonal Mind · CC0',
      listeningCaption: 'Ich höre zu …',
      greeting: 'Hallo, ich bin Axi.',
      lockedCaption:
        'Dieser Axi ist privat. Gib in den Einstellungen den Zugangscode ein.',
    },
    conversation: {
      clear: 'Neu anfangen',
      you: 'Du',
    },
    mic: {
      hold: 'Gedrückt halten & sprechen',
      requesting: 'Mikrofon wird geöffnet …',
      recording: 'Loslassen zum Senden',
      transcribing: 'Sprache wird erkannt …',
      thinking: 'Axi denkt nach …',
      speaking: 'Gedrückt halten, um zu unterbrechen',
      stop: 'Stopp',
      hint: 'Mit Maus oder Finger halten und sprechen. Dein Browser erkennt die Sprache. Mit der Tastatur: Leertaste oder Eingabetaste.',
      locked: 'Zugangscode eingeben',
      lockedHint: 'Öffne die Einstellungen und gib den Zugangscode ein.',
    },
    debug: {
      label: 'Text-Chat (Debug)',
      placeholder: 'Schreib Axi eine Nachricht …',
      send: 'Senden',
      hint: 'Tippe eine Nachricht. Axi antwortet mit Stimme und bewegt den Mund.',
    },
    settings: {
      open: 'Einstellungen öffnen',
      close: 'Einstellungen schließen',
      eyebrow: 'Dein Zuhause',
      title: 'Einstellungen',
      accessTitle: 'Zugang',
      accessLabel: 'Zugangscode',
      accessPlaceholder: 'Code eingeben',
      accessHint:
        'Der Server braucht diesen Code, bevor er Cohere oder Edge TTS nutzt. Der Code bleibt in diesem Browser.',
      accessSave: 'Speichern',
      accessChecking: 'Wird geprüft …',
      accessActive: 'Zugang ist aktiv.',
      accessClear: 'Code entfernen',
      accessServiceLabel: 'Zugang',
      languageTitle: 'Sprache',
      languageHint: 'Ein Sprachwechsel startet ein neues Gespräch.',
      conversationTitle: 'Gespräch',
      conversationNote: 'Dein Verlauf bleibt nur in diesem Browser.',
      conversationEmpty: 'Noch keine Nachrichten.',
      connectionTitle: 'Verbindung',
      openaiLabel: 'Cohere',
      sttLabel: 'Spracherkennung (Browser)',
      ttsLabel: 'Edge TTS (kostenlos)',
      readyLabel: 'Bereit',
      missingServiceLabel: 'Fehlt',
      unavailableLabel: 'Nicht verfügbar',
      checkingLabel: 'Verbindung wird geprüft …',
      setupTitle: 'Fast fertig',
      setupBody:
        'Lokal trägst du die Werte in die .env-Datei ein und startest den Server neu. Auf Freebuff trägst du sie unter Sites → Secrets ein und lädst die Seite neu.',
      sttUnsupportedTitle: 'Spracherkennung nicht verfügbar',
      sttUnsupportedBody:
        'Dein Browser kann keine Sprache erkennen. Nutze Chrome, Edge oder Safari (auch auf dem Handy) oder Firefox am Computer.',
      offlineTitle: 'Axi ist gerade nicht erreichbar',
      offlineBody: 'Prüfe deine Verbindung und lade die Seite neu.',
      missingVarsLabel: 'Es fehlt:',
      allReadyLabel: 'Alle Dienste sind eingerichtet.',
      aboutTitle: 'Über Axi',
      aboutBody:
        'Axi ist ein kleiner Axolotl mit einer Vorliebe für Zauberhüte und gute Gespräche. Er wohnt in diesem Cottage und hört dir gern zu.',
      privacy:
        'Gespräche bleiben nur in diesem Browser. Sprache erkennt die Spracherkennung deines Browsers (Google in Chrome, Microsoft in Edge, Apple in Safari). Texte gehen an Cohere und für die Sprachausgabe an Edge TTS.',
    },
    errors: {
      access_required:
        'Für Axi ist ein Zugangscode nötig. Öffne die Einstellungen und gib den Code ein.',
      mic_denied:
        'Der Mikrofonzugriff wurde nicht erlaubt. Erlaube ihn im Browser und versuch es noch einmal.',
      mic_missing: 'Ich finde kein Mikrofon. Prüfe, ob eines angeschlossen ist.',
      too_short:
        'Das war zu kurz. Halte den Knopf gedrückt und sprich einen ganzen Satz.',
      no_speech: 'Ich habe nichts verstanden. Versuch es bitte noch einmal.',
      stt_unsupported:
        'Dein Browser kann keine Sprache erkennen. Nutze Chrome, Edge oder Safari (auch auf dem Handy) oder Firefox am Computer.',
      stt_network:
        'Die Spracherkennung des Browsers braucht eine Internetverbindung. Prüfe deine Verbindung.',
      stt_failed:
        'Die Spracherkennung des Browsers hat nicht geantwortet. Versuch es bitte noch einmal.',
      not_configured:
        'Axi ist noch nicht vollständig eingerichtet. Lokal fehlen Werte in der .env-Datei. Auf Freebuff fehlen Werte unter Sites → Secrets.',
      openai_auth:
        'Der Cohere-Schlüssel wurde abgelehnt. Prüfe OPENAI_API_KEY in der .env-Datei oder unter Sites → Secrets.',
      rate_limited:
        'Gerade sind zu viele Anfragen unterwegs. Warte kurz und versuch es noch einmal.',
      timeout: 'Das hat zu lange gedauert. Versuch es bitte noch einmal.',
      network: 'Der Server ist nicht erreichbar. Prüfe deine Verbindung.',
      tts_error:
        'Die kostenlose Sprachausgabe (Edge TTS) hat nicht geantwortet. Versuch es bitte noch einmal.',
      openai_error:
        'Der Cohere-Endpunkt hat keine Antwort geliefert. Prüfe OPENAI_MODEL und OPENAI_BASE_URL.',
      generic: 'Etwas ist schiefgelaufen. Versuch es bitte noch einmal.',
    },
  },
  nl: {
    meta: { title: 'Axi — Jouw axolotl thuis' },
    tagline: 'Je kleine axolotl thuis.',
    languageLabel: 'Taal',
    languages: { de: 'Deutsch', nl: 'Nederlands' },
    status: {
      idle: 'Klaar',
      requesting_mic: 'Microfoon openen',
      recording: 'Axi luistert',
      transcribing: 'Spraak herkennen',
      thinking: 'Axi denkt na',
      speaking: 'Axi praat',
      error: 'Er ging iets mis',
    },
    scene: {
      ariaLabel: 'Axi, de 3D-axolotl, in zijn huisje',
      loading: 'Axi wordt wakker',
      loadError: 'Axi kon niet worden geladen.',
      retry: 'Opnieuw proberen',
      credit: 'Axolotl: Polygonal Mind · CC0',
      listeningCaption: 'Ik luister …',
      greeting: 'Hallo, ik ben Axi.',
      lockedCaption:
        'Deze Axi is privé. Voer in de instellingen de toegangscode in.',
    },
    conversation: {
      clear: 'Opnieuw beginnen',
      you: 'Jij',
    },
    mic: {
      hold: 'Ingedrukt houden & praten',
      requesting: 'Microfoon wordt geopend …',
      recording: 'Loslaten om te versturen',
      transcribing: 'Spraak wordt herkend …',
      thinking: 'Axi denkt na …',
      speaking: 'Ingedrukt houden om te onderbreken',
      stop: 'Stop',
      hint: 'Houd vast met je muis of vinger en praat. Je browser herkent de spraak. Met het toetsenbord: spatiebalk of Enter.',
      locked: 'Toegangscode invoeren',
      lockedHint: 'Open de instellingen en voer de toegangscode in.',
    },
    debug: {
      label: 'Tekstchat (debug)',
      placeholder: 'Typ een bericht voor Axi …',
      send: 'Versturen',
      hint: 'Typ een bericht. Axi antwoordt met stem en beweegt de mond.',
    },
    settings: {
      open: 'Instellingen openen',
      close: 'Instellingen sluiten',
      eyebrow: 'Jouw huisje',
      title: 'Instellingen',
      accessTitle: 'Toegang',
      accessLabel: 'Toegangscode',
      accessPlaceholder: 'Code invoeren',
      accessHint:
        'De server heeft deze code nodig voordat hij Cohere of Edge TTS gebruikt. De code blijft in deze browser.',
      accessSave: 'Opslaan',
      accessChecking: 'Wordt gecontroleerd …',
      accessActive: 'Toegang is actief.',
      accessClear: 'Code verwijderen',
      accessServiceLabel: 'Toegang',
      languageTitle: 'Taal',
      languageHint: 'Als je van taal wisselt, begint een nieuw gesprek.',
      conversationTitle: 'Gesprek',
      conversationNote: 'Je gesprek blijft alleen in deze browser.',
      conversationEmpty: 'Nog geen berichten.',
      connectionTitle: 'Verbinding',
      openaiLabel: 'Cohere',
      sttLabel: 'Spraakherkenning (browser)',
      ttsLabel: 'Edge TTS (gratis)',
      readyLabel: 'Klaar',
      missingServiceLabel: 'Ontbreekt',
      unavailableLabel: 'Niet beschikbaar',
      checkingLabel: 'Verbinding wordt gecontroleerd …',
      setupTitle: 'Bijna klaar',
      setupBody:
        'Lokaal zet je de ontbrekende waarden in het .env-bestand en start je de server opnieuw. Op Freebuff zet je ze onder Sites → Secrets en laad je de pagina opnieuw.',
      sttUnsupportedTitle: 'Spraakherkenning niet beschikbaar',
      sttUnsupportedBody:
        'Je browser kan geen spraak herkennen. Gebruik Chrome, Edge of Safari (ook op je telefoon) of Firefox op een computer.',
      offlineTitle: 'Axi is nu niet bereikbaar',
      offlineBody: 'Controleer je verbinding en laad de pagina opnieuw.',
      missingVarsLabel: 'Nog nodig:',
      allReadyLabel: 'Alle diensten zijn ingesteld.',
      aboutTitle: 'Over Axi',
      aboutBody:
        'Axi is een kleine axolotl die houdt van tovenaarshoeden en goede gesprekken. Hij woont in dit huisje en luistert graag naar je.',
      privacy:
        'Gesprekken blijven alleen in deze browser. Spraak wordt herkend door de spraakherkenning van je browser (Google in Chrome, Microsoft in Edge, Apple in Safari). Teksten gaan naar Cohere en voor de stem naar Edge TTS.',
    },
    errors: {
      access_required:
        'Voor Axi is een toegangscode nodig. Open de instellingen en voer de code in.',
      mic_denied:
        'De microfoon is niet toegestaan. Sta toegang toe in je browser en probeer het opnieuw.',
      mic_missing:
        'Ik kan geen microfoon vinden. Controleer of er een is aangesloten.',
      too_short:
        'Dat was te kort. Houd de knop ingedrukt en spreek een hele zin.',
      no_speech: 'Ik heb niets verstaan. Probeer het nog eens.',
      stt_unsupported:
        'Je browser kan geen spraak herkennen. Gebruik Chrome, Edge of Safari (ook op je telefoon) of Firefox op een computer.',
      stt_network:
        'De spraakherkenning van je browser heeft een internetverbinding nodig. Controleer je verbinding.',
      stt_failed:
        'De spraakherkenning van je browser gaf geen antwoord. Probeer het nog eens.',
      not_configured:
        'Axi is nog niet volledig ingesteld. Lokaal ontbreken waarden in het .env-bestand. Op Freebuff ontbreken waarden onder Sites → Secrets.',
      openai_auth:
        'De Cohere-sleutel is geweigerd. Controleer OPENAI_API_KEY in het .env-bestand of onder Sites → Secrets.',
      rate_limited:
        'Er zijn even te veel aanvragen. Wacht heel even en probeer het opnieuw.',
      timeout: 'Dat duurde te lang. Probeer het nog eens.',
      network: 'De server is niet bereikbaar. Controleer je verbinding.',
      tts_error:
        'De gratis stem (Edge TTS) gaf geen antwoord. Probeer het nog eens.',
      openai_error:
        'Het Cohere-endpoint gaf geen antwoord. Controleer OPENAI_MODEL en OPENAI_BASE_URL.',
      generic: 'Er ging iets mis. Probeer het nog eens.',
    },
  },
};

import {
  useEffect,
  useRef,
  useState,
  type FormEvent as ReactFormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AvatarStage } from './components/AvatarStage';
import {
  AlertIcon,
  CloseIcon,
  GearIcon,
  MicIcon,
  ResetIcon,
  StopIcon,
} from './components/Icons';
import { COPY } from './copy';
import {
  api,
  ApiError,
  clearAccessCode,
  getAccessCode,
  isAbortError,
  storeAccessCode,
} from './lib/api';
import { SpeechPlayer } from './lib/player';
import {
  isSpeechRecognitionSupported,
  SpeechError,
  SpeechRecognizer,
} from './lib/speech';
import { splitForSpeech } from './lib/text';
import type {
  ConversationMessage,
  HealthResponse,
  Language,
  Phase,
  Presence,
} from './types';

function detectLanguage(): Language {
  if (
    typeof navigator !== 'undefined' &&
    navigator.language.toLowerCase().startsWith('nl')
  ) {
    return 'nl';
  }
  return 'de';
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatSeconds(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function isDebugPath(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname.replace(/\/+$/, '') === '/debug';
}

export default function App() {
  const [language, setLanguage] = useState<Language>(detectLanguage);
  const [phase, setPhase] = useState<Phase>('idle');
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [browserSttSupported] = useState(isSpeechRecognitionSupported);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthOffline, setHealthOffline] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hasAccessCode, setHasAccessCode] = useState(
    () => getAccessCode().length > 0,
  );
  const [accessInput, setAccessInput] = useState('');
  const [accessChecking, setAccessChecking] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [debugInput, setDebugInput] = useState('');

  const debugMode = isDebugPath();
  const copy = COPY[language];
  const accessLocked =
    health !== null && health.access.configured && !hasAccessCode;
  const copyRef = useRef(copy);
  const languageRef = useRef<Language>(language);
  const phaseRef = useRef<Phase>('idle');
  const messagesRef = useRef<ConversationMessage[]>([]);
  const pressingRef = useRef(false);
  const finishingRef = useRef(false);
  const turnAbortRef = useRef<AbortController | null>(null);
  const recognizerRef = useRef<SpeechRecognizer | null>(null);
  const playerRef = useRef<SpeechPlayer | null>(null);
  const startedAtRef = useRef(0);
  const endPressRef = useRef<() => void>(() => undefined);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const settingsCloseRef = useRef<HTMLButtonElement | null>(null);
  const historyRef = useRef<HTMLOListElement | null>(null);
  const accessInputRef = useRef<HTMLInputElement | null>(null);
  const accessCheckAbortRef = useRef<AbortController | null>(null);
  const autoOpenedAccessRef = useRef(false);
  const accessLockedRef = useRef(false);

  copyRef.current = copy;
  accessLockedRef.current = accessLocked;

  const updatePhase = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const commitMessages = (
    updater: (previous: ConversationMessage[]) => ConversationMessage[],
  ) => {
    const next = updater(messagesRef.current);
    messagesRef.current = next;
    setMessages(next);
  };

  const appendMessage = (role: 'user' | 'assistant', content: string) => {
    commitMessages((previous) => [
      ...previous,
      { id: makeId(), role, content },
    ]);
  };

  const getPlayer = () => {
    if (!playerRef.current) {
      playerRef.current = new SpeechPlayer();
    }
    return playerRef.current;
  };

  const abortActiveTurn = () => {
    const abort = turnAbortRef.current;
    turnAbortRef.current = null;
    abort?.abort();
    playerRef.current?.stop();
  };

  const handleFailure = (error: unknown) => {
    let code = 'generic';

    if (error instanceof SpeechError) {
      code = error.code;
    } else if (error instanceof ApiError) {
      code = error.code;
    } else if (error instanceof Error && error.message === 'audio_decode_failed') {
      code = 'tts_error';
    }

    if (!(code in copyRef.current.errors)) {
      code = 'generic';
    }

    if (error instanceof ApiError && error.code === 'access_required') {
      clearAccessCode();
      setHasAccessCode(false);
      setAccessInput('');
      setAccessError(copyRef.current.errors.access_required);
      setSettingsOpen(true);
    }

    recognizerRef.current?.cancel();
    pressingRef.current = false;
    finishingRef.current = false;
    setCaption('');
    setErrorCode(code);
    updatePhase('error');
  };

  async function speakReply(
    text: string,
    lang: Language,
    signal: AbortSignal,
  ): Promise<void> {
    const sentences = splitForSpeech(text);
    if (sentences.length === 0) return;

    const player = getPlayer();
    const tasks = sentences.map((sentence) =>
      api.speak(sentence, lang, signal).then(
        (clip) => ({ ok: true as const, clip }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
    );

    for (let index = 0; index < tasks.length; index += 1) {
      const result = await tasks[index];
      if (signal.aborted) return;
      if (!result.ok) throw result.error;

      setCaption(sentences[index]);
      await player.playClip(result.clip, signal);
      if (signal.aborted) return;
    }
  }

  async function startListeningInternal(): Promise<void> {
    const recognizer = recognizerRef.current;
    if (!recognizer) {
      pressingRef.current = false;
      updatePhase('idle');
      return;
    }

    try {
      await recognizer.start(languageRef.current);

      if (!pressingRef.current) {
        recognizer.cancel();
        if (phaseRef.current === 'requesting_mic') {
          updatePhase('idle');
        }
        return;
      }

      startedAtRef.current = Date.now();
      setElapsedMs(0);
      updatePhase('recording');
    } catch (error) {
      if (!pressingRef.current) {
        if (phaseRef.current === 'requesting_mic') {
          updatePhase('idle');
        }
        return;
      }
      pressingRef.current = false;
      handleFailure(error);
    }
  }

  async function runTurn(text: string, lang: Language): Promise<void> {
    const abort = new AbortController();
    turnAbortRef.current?.abort();
    turnAbortRef.current = abort;

    try {
      appendMessage('user', text);
      updatePhase('thinking');

      const history = messagesRef.current.slice(-10);
      const { reply } = await api.chat(history, lang, abort.signal);
      if (abort.signal.aborted) return;

      const cleanReply = reply.trim();
      if (!cleanReply) {
        throw new ApiError('openai_error', 502);
      }

      appendMessage('assistant', cleanReply);
      updatePhase('speaking');

      await speakReply(cleanReply, lang, abort.signal);
      if (abort.signal.aborted) return;
      if (turnAbortRef.current === abort) {
        updatePhase('idle');
      }
    } catch (error) {
      if (isAbortError(error)) return;

      if (turnAbortRef.current === abort) {
        abort.abort();
        playerRef.current?.stop();
        handleFailure(error);
      }
    } finally {
      if (turnAbortRef.current === abort) {
        turnAbortRef.current = null;
      }
    }
  }

  async function finishListeningInternal(): Promise<void> {
    if (finishingRef.current) return;
    const recognizer = recognizerRef.current;
    if (!recognizer) return;

    finishingRef.current = true;
    updatePhase('transcribing');

    let transcript: string;
    try {
      transcript = await recognizer.stop();
    } catch (error) {
      finishingRef.current = false;
      handleFailure(error);
      return;
    }
    finishingRef.current = false;
    setCaption('');

    await runTurn(transcript, languageRef.current);
  }

  function handlePressStart() {
    if (accessLockedRef.current) {
      setSettingsOpen(true);
      return;
    }

    const current = phaseRef.current;
    if (
      current === 'requesting_mic' ||
      current === 'recording' ||
      current === 'transcribing' ||
      current === 'thinking'
    ) {
      return;
    }
    if (pressingRef.current) return;

    pressingRef.current = true;
    setErrorCode(null);

    if (current === 'speaking') {
      abortActiveTurn();
      setCaption('');
    }

    try {
      void getPlayer().unlock().catch(() => undefined);
    } catch {
      // Web Audio will be created again when there is something to play.
    }

    if (!recognizerRef.current) {
      recognizerRef.current = new SpeechRecognizer({
        onInterim: (text) => {
          if (phaseRef.current === 'recording') setCaption(text);
        },
        onAutoStop: () => {
          if (phaseRef.current === 'recording' && pressingRef.current) {
            pressingRef.current = false;
            void finishListeningInternal();
          }
        },
        onError: (error) => {
          if (phaseRef.current === 'recording') {
            pressingRef.current = false;
            handleFailure(error);
          }
        },
      });
    }

    updatePhase('requesting_mic');
    void startListeningInternal();
  }

  function handlePressEnd() {
    if (!pressingRef.current) return;
    pressingRef.current = false;

    if (phaseRef.current === 'recording') {
      void finishListeningInternal();
    }
  }

  function handleStop() {
    const abort = turnAbortRef.current;
    turnAbortRef.current = null;
    abort?.abort();
    playerRef.current?.stop();
    recognizerRef.current?.cancel();
    pressingRef.current = false;
    finishingRef.current = false;
    setCaption('');
    updatePhase('idle');
  }

  function handleClear() {
    const current = phaseRef.current;
    if (
      current === 'requesting_mic' ||
      current === 'recording' ||
      current === 'transcribing' ||
      current === 'thinking'
    ) {
      return;
    }

    if (current === 'speaking') {
      handleStop();
    } else {
      setErrorCode(null);
      updatePhase('idle');
    }

    messagesRef.current = [];
    setMessages([]);
    setCaption('');
  }

  async function handleAccessSubmit(event: ReactFormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = accessInput.trim();
    if (!code || accessChecking) return;

    accessCheckAbortRef.current?.abort();
    const controller = new AbortController();
    accessCheckAbortRef.current = controller;
    setAccessChecking(true);
    setAccessError(null);

    try {
      await api.checkAccess(code, controller.signal);
      if (controller.signal.aborted) return;

      storeAccessCode(code);
      setHasAccessCode(true);
      setAccessInput('');
      if (errorCode === 'access_required') {
        setErrorCode(null);
        if (phaseRef.current === 'error') updatePhase('idle');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const errorName = error instanceof ApiError ? error.code : 'generic';
      setAccessError(
        copyRef.current.errors[errorName] ?? copyRef.current.errors.generic,
      );
    } finally {
      if (accessCheckAbortRef.current === controller) {
        accessCheckAbortRef.current = null;
        setAccessChecking(false);
      }
    }
  }

  function handleAccessClear() {
    accessCheckAbortRef.current?.abort();
    accessCheckAbortRef.current = null;
    clearAccessCode();
    setHasAccessCode(false);
    setAccessInput('');
    setAccessError(null);
    setAccessChecking(false);
  }

  function handleLanguageChange(next: Language) {
    if (next === languageRef.current) return;

    const current = phaseRef.current;
    if (
      current === 'requesting_mic' ||
      current === 'recording' ||
      current === 'transcribing' ||
      current === 'thinking'
    ) {
      return;
    }

    if (current === 'speaking') {
      handleStop();
    } else {
      setErrorCode(null);
      updatePhase('idle');
    }

    messagesRef.current = [];
    setMessages([]);
    setCaption('');
    languageRef.current = next;
    setLanguage(next);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const current = phaseRef.current;
    if (current !== 'idle' && current !== 'speaking' && current !== 'error') {
      return;
    }

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional; window pointerup also ends the press.
    }

    handlePressStart();
  }

  function handlePointerUp() {
    handlePressEnd();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;

    const current = phaseRef.current;
    if (current !== 'idle' && current !== 'speaking' && current !== 'error') {
      return;
    }
    handlePressStart();
  }

  function handleKeyUp(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    handlePressEnd();
  }

  function handleDebugSubmit(event: ReactFormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (accessLockedRef.current) {
      setSettingsOpen(true);
      return;
    }

    const text = debugInput.trim();
    if (!text) return;

    const current = phaseRef.current;
    if (
      current === 'requesting_mic' ||
      current === 'recording' ||
      current === 'transcribing' ||
      current === 'thinking'
    ) {
      return;
    }

    if (current === 'speaking') {
      abortActiveTurn();
      setCaption('');
    }

    setDebugInput('');
    setErrorCode(null);

    try {
      void getPlayer().unlock().catch(() => undefined);
    } catch {
      // Web Audio will be created again when there is something to play.
    }

    void runTurn(text, languageRef.current);
  }

  endPressRef.current = handlePressEnd;

  useEffect(() => {
    const controller = new AbortController();
    api
      .health(controller.signal)
      .then((result) => {
        setHealth(result);
        setHealthOffline(false);
        if (
          result.access.configured &&
          getAccessCode().length === 0 &&
          !autoOpenedAccessRef.current
        ) {
          autoOpenedAccessRef.current = true;
          setSettingsOpen(true);
        }
      })
      .catch((error) => {
        if (!isAbortError(error)) setHealthOffline(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    languageRef.current = language;
    document.documentElement.lang = language;
    document.title = copy.meta.title;
  }, [language, copy]);

  useEffect(() => {
    if (phase !== 'recording') {
      setElapsedMs(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (!settingsOpen) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      (accessLockedRef.current
        ? accessInputRef.current
        : settingsCloseRef.current
      )?.focus({ preventScroll: true });
    });

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKey);
      (settingsButtonRef.current ?? previous)?.focus({ preventScroll: true });
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!settingsOpen || !historyRef.current) return;
    historyRef.current.scrollTop = historyRef.current.scrollHeight;
  }, [settingsOpen, messages, phase]);

  useEffect(() => {
    return () => {
      turnAbortRef.current?.abort();
      accessCheckAbortRef.current?.abort();
      playerRef.current?.dispose();
      recognizerRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    const endPress = () => endPressRef.current();
    window.addEventListener('pointerup', endPress);
    window.addEventListener('pointercancel', endPress);
    window.addEventListener('blur', endPress);
    return () => {
      window.removeEventListener('pointerup', endPress);
      window.removeEventListener('pointercancel', endPress);
      window.removeEventListener('blur', endPress);
    };
  }, []);

  const busy =
    phase === 'requesting_mic' ||
    phase === 'recording' ||
    phase === 'transcribing' ||
    phase === 'thinking';
  const waiting =
    phase === 'requesting_mic' ||
    phase === 'transcribing' ||
    phase === 'thinking';
  const isRecording = phase === 'recording';

  const presence: Presence =
    phase === 'speaking'
      ? 'speaking'
      : phase === 'recording' || phase === 'requesting_mic'
        ? 'listening'
        : phase === 'transcribing' || phase === 'thinking'
          ? 'thinking'
          : 'idle';

  const pttLabel = accessLocked
    ? copy.mic.locked
    : phase === 'requesting_mic'
      ? copy.mic.requesting
      : phase === 'recording'
        ? copy.mic.recording
        : phase === 'transcribing'
          ? copy.mic.transcribing
          : phase === 'thinking'
            ? copy.mic.thinking
            : phase === 'speaking'
              ? copy.mic.speaking
              : copy.mic.hold;

  const pttClass = [
    'ptt-button',
    isRecording ? 'is-recording' : '',
    waiting ? 'is-waiting' : '',
    phase === 'speaking' ? 'is-speaking' : '',
    phase === 'error' ? 'is-error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const statusLabel = copy.status[phase];
  const errorMessage = errorCode
    ? copy.errors[errorCode] ?? copy.errors.generic
    : null;
  const missingConfig = health
    ? [
        ...health.access.missing,
        ...health.openai.missing,
        ...health.tts.missing,
      ]
    : [];
  const showSetup = health !== null && missingConfig.length > 0;
  const showOffline = healthOffline && health === null;
  const needsAttention =
    showSetup ||
    showOffline ||
    accessLocked ||
    (!debugMode && !browserSttSupported);
  const stageCaption =
    caption ||
    (accessLocked
      ? copy.scene.lockedCaption
      : phase === 'recording'
        ? copy.scene.listeningCaption
        : !errorCode && phase === 'idle' && messages.length === 0
          ? copy.scene.greeting
          : null);

  return (
    <div className="app">
      <main className="scene" inert={settingsOpen ? true : undefined}>
        <AvatarStage
          getMouthWeights={() =>
            playerRef.current?.getMouthWeights() ?? null
          }
          presence={presence}
          ariaLabel={copy.scene.ariaLabel}
          loadingLabel={copy.scene.loading}
          errorLabel={copy.scene.loadError}
          retryLabel={copy.scene.retry}
        />

        <header className="topbar">
          <div className="brand-chip">
            <img
              className="brand-sticker"
              src="/models/axolotl.png"
              alt=""
              draggable={false}
            />
            <div className="brand-text">
              <span className="brand-mark">
                Axi<span className="brand-dot">.</span>
              </span>
              <span className="brand-tagline">{copy.tagline}</span>
            </div>
          </div>

          <button
            ref={settingsButtonRef}
            type="button"
            className="settings-button"
            aria-label={copy.settings.open}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            title={copy.settings.open}
            onClick={() => setSettingsOpen(true)}
          >
            <GearIcon size={20} />
            <span className="settings-button-label">{copy.settings.title}</span>
            {needsAttention ? (
              <span className="settings-alert" aria-hidden="true" />
            ) : null}
          </button>
        </header>

        <div
          className={`stage-status stage-status--${phase}`}
          role="status"
          aria-live="polite"
        >
          <span className="status-dot" aria-hidden="true" />
          <span>
            {statusLabel}
            {isRecording ? ` · ${formatSeconds(elapsedMs)}` : ''}
          </span>
        </div>

        <div className="talk-dock">
          {errorMessage ? (
            <div className="error-note" role="alert">
              <AlertIcon />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          {stageCaption ? (
            <p className="stage-caption" aria-live="polite">
              {stageCaption}
            </p>
          ) : null}

          {debugMode ? (
            <form className="debug-form" onSubmit={handleDebugSubmit}>
              <label className="debug-label" htmlFor="debug-input">
                {copy.debug.label}
              </label>
              <div className="debug-row">
                <input
                  id="debug-input"
                  className="debug-input"
                  type="text"
                  value={debugInput}
                  onChange={(event) => {
                    setDebugInput(event.target.value);
                    if (errorCode) setErrorCode(null);
                  }}
                  placeholder={copy.debug.placeholder}
                  autoComplete="off"
                  enterKeyHint="send"
                  aria-describedby="debug-hint"
                  disabled={busy || accessLocked}
                />
                <button
                  type="submit"
                  className="debug-send"
                  disabled={
                    busy || accessLocked || debugInput.trim().length === 0
                  }
                >
                  {copy.debug.send}
                </button>
              </div>
              {phase === 'speaking' ? (
                <button
                  type="button"
                  className="stop-button"
                  onClick={handleStop}
                >
                  <StopIcon />
                  <span>{copy.mic.stop}</span>
                </button>
              ) : null}
              <p className="debug-hint" id="debug-hint">
                {accessLocked ? copy.mic.lockedHint : copy.debug.hint}
              </p>
            </form>
          ) : (
            <>
              <div className="ptt-row">
                <span aria-hidden="true" />

                <button
                  type="button"
                  className={pttClass}
                  aria-label={pttLabel}
                  aria-disabled={waiting ? 'true' : undefined}
                  aria-describedby="mic-hint"
                  onPointerDown={handlePointerDown}
                  onPointerUp={handlePointerUp}
                  onKeyDown={handleKeyDown}
                  onKeyUp={handleKeyUp}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <span className="ptt-icon" aria-hidden="true">
                    {waiting ? (
                      <span className="button-spinner" />
                    ) : (
                      <MicIcon size={30} />
                    )}
                  </span>
                </button>

                <div className="talk-side">
                  {phase === 'speaking' ? (
                    <button
                      type="button"
                      className="stop-button"
                      onClick={handleStop}
                    >
                      <StopIcon />
                      <span>{copy.mic.stop}</span>
                    </button>
                  ) : null}
                </div>
              </div>

              <span className="ptt-label">{pttLabel}</span>
              <p className="mic-hint" id="mic-hint">
                {accessLocked ? copy.mic.lockedHint : copy.mic.hint}
              </p>
            </>
          )}
        </div>
      </main>

      {settingsOpen ? (
        <div
          className="settings-layer"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}
        >
          <aside
            className="settings-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            <header className="settings-head">
              <div>
                <p className="settings-eyebrow">{copy.settings.eyebrow}</p>
                <h2 id="settings-title">{copy.settings.title}</h2>
              </div>
              <button
                ref={settingsCloseRef}
                type="button"
                className="settings-close"
                aria-label={copy.settings.close}
                onClick={() => setSettingsOpen(false)}
              >
                <CloseIcon />
              </button>
            </header>

            <div className="settings-body">
              <section className="settings-section">
                <h3>{copy.settings.accessTitle}</h3>
                <form className="access-form" onSubmit={handleAccessSubmit}>
                  <label className="access-label" htmlFor="access-code">
                    {copy.settings.accessLabel}
                  </label>
                  <div className="access-row">
                    <input
                      ref={accessInputRef}
                      id="access-code"
                      className="access-input"
                      type="password"
                      value={accessInput}
                      onChange={(event) => {
                        setAccessInput(event.target.value);
                        if (accessError) setAccessError(null);
                      }}
                      placeholder={copy.settings.accessPlaceholder}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-describedby="access-hint"
                      disabled={accessChecking}
                    />
                    <button
                      type="submit"
                      className="access-submit"
                      disabled={
                        accessChecking || accessInput.trim().length === 0
                      }
                    >
                      {accessChecking
                        ? copy.settings.accessChecking
                        : copy.settings.accessSave}
                    </button>
                  </div>
                </form>
                {accessError ? (
                  <p className="access-message is-error" role="alert">
                    {accessError}
                  </p>
                ) : null}
                {hasAccessCode ? (
                  <div className="access-current">
                    <span className="access-message is-ok">
                      {copy.settings.accessActive}
                    </span>
                    <button
                      type="button"
                      className="clear-button"
                      onClick={handleAccessClear}
                    >
                      <ResetIcon />
                      <span>{copy.settings.accessClear}</span>
                    </button>
                  </div>
                ) : null}
                <p className="section-hint" id="access-hint">
                  {copy.settings.accessHint}
                </p>
              </section>

              <section className="settings-section">
                <h3>{copy.settings.languageTitle}</h3>
                <div
                  className="lang-switch"
                  role="group"
                  aria-label={copy.languageLabel}
                >
                  {(['de', 'nl'] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`lang-option ${language === code ? 'is-active' : ''}`}
                      aria-pressed={language === code}
                      disabled={busy}
                      onClick={() => handleLanguageChange(code)}
                    >
                      {copy.languages[code]}
                    </button>
                  ))}
                </div>
                <p className="section-hint">{copy.settings.languageHint}</p>
              </section>

              <section className="settings-section">
                <div className="section-head">
                  <h3>{copy.settings.conversationTitle}</h3>
                  <button
                    type="button"
                    className="clear-button"
                    onClick={handleClear}
                    disabled={busy || messages.length === 0}
                  >
                    <ResetIcon />
                    <span>{copy.conversation.clear}</span>
                  </button>
                </div>
                <p className="section-hint">{copy.settings.conversationNote}</p>
                {messages.length > 0 ? (
                  <ol className="history-list" ref={historyRef}>
                    {messages.map((message) => (
                      <li
                        key={message.id}
                        className={`history-item history-item--${message.role}`}
                      >
                        <span className="history-role">
                          {message.role === 'user'
                            ? copy.conversation.you
                            : 'Axi'}
                        </span>
                        <p>{message.content}</p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="settings-empty">
                    {copy.settings.conversationEmpty}
                  </p>
                )}
              </section>

              <section className="settings-section">
                <h3>{copy.settings.connectionTitle}</h3>
                {health ? (
                  <div className="service-list">
                    <div className="service-row">
                      <span
                        className={`service-dot ${health.access.configured ? 'is-ok' : 'is-missing'}`}
                        aria-hidden="true"
                      />
                      <span className="service-name">
                        {copy.settings.accessServiceLabel}
                      </span>
                      <span
                        className={`service-state ${health.access.configured ? 'is-ok' : 'is-missing'}`}
                      >
                        {health.access.configured
                          ? copy.settings.readyLabel
                          : copy.settings.missingServiceLabel}
                      </span>
                    </div>
                    <div className="service-row">
                      <span
                        className={`service-dot ${health.openai.configured ? 'is-ok' : 'is-missing'}`}
                        aria-hidden="true"
                      />
                      <span className="service-name">
                        {copy.settings.openaiLabel}
                      </span>
                      <span
                        className={`service-state ${health.openai.configured ? 'is-ok' : 'is-missing'}`}
                      >
                        {health.openai.configured
                          ? copy.settings.readyLabel
                          : copy.settings.missingServiceLabel}
                      </span>
                    </div>
                    {!debugMode ? (
                      <div className="service-row">
                        <span
                          className={`service-dot ${browserSttSupported ? 'is-ok' : 'is-missing'}`}
                          aria-hidden="true"
                        />
                        <span className="service-name">
                          {copy.settings.sttLabel}
                        </span>
                        <span
                          className={`service-state ${browserSttSupported ? 'is-ok' : 'is-missing'}`}
                        >
                          {browserSttSupported
                            ? copy.settings.readyLabel
                            : copy.settings.unavailableLabel}
                        </span>
                      </div>
                    ) : null}
                    <div className="service-row">
                      <span
                        className={`service-dot ${health.tts.configured ? 'is-ok' : 'is-missing'}`}
                        aria-hidden="true"
                      />
                      <span className="service-name">
                        {copy.settings.ttsLabel}
                      </span>
                      <span
                        className={`service-state ${health.tts.configured ? 'is-ok' : 'is-missing'}`}
                      >
                        {health.tts.configured
                          ? copy.settings.readyLabel
                          : copy.settings.missingServiceLabel}
                      </span>
                    </div>
                  </div>
                ) : null}

                {showSetup ? (
                  <div className="setup-note" role="note">
                    <strong>{copy.settings.setupTitle}</strong>
                    <p>{copy.settings.setupBody}</p>
                    <div className="setup-missing">
                      <span>{copy.settings.missingVarsLabel}</span>
                      {missingConfig.map((name) => (
                        <code key={name}>{name}</code>
                      ))}
                    </div>
                  </div>
                ) : null}

                {showOffline ? (
                  <div className="setup-note" role="note">
                    <strong>{copy.settings.offlineTitle}</strong>
                    <p>{copy.settings.offlineBody}</p>
                  </div>
                ) : null}

                {!debugMode && !browserSttSupported ? (
                  <div className="setup-note" role="note">
                    <strong>{copy.settings.sttUnsupportedTitle}</strong>
                    <p>{copy.settings.sttUnsupportedBody}</p>
                  </div>
                ) : null}

                {health &&
                missingConfig.length === 0 &&
                (debugMode || browserSttSupported) ? (
                  <p className="settings-ok">{copy.settings.allReadyLabel}</p>
                ) : null}

                {!health && !healthOffline ? (
                  <p className="section-hint">{copy.settings.checkingLabel}</p>
                ) : null}
              </section>

              <section className="settings-section">
                <h3>{copy.settings.aboutTitle}</h3>
                <div className="about-card">
                  <img src="/models/axolotl.png" alt="" draggable={false} />
                  <p>{copy.settings.aboutBody}</p>
                </div>
                <p className="section-hint">{copy.settings.privacy}</p>
                <a
                  className="credit-link"
                  href="https://mint.gg/free-vrm-3d-models"
                  target="_blank"
                  rel="noreferrer"
                >
                  {copy.scene.credit}
                </a>
              </section>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}

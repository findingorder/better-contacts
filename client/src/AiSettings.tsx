import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  chatWithLanguageModel, fetchLanguageModels, fetchLanguageModelSettings, saveLanguageModelSettings,
  type ChatTurn, type LanguageModelOption, type LanguageModelProvider, type LanguageModelSettings,
} from "./api";

const providers: { id: LanguageModelProvider; name: string; company: string; keyPrefix: string; keyPage: string; signUp: string }[] = [
  {
    id: "anthropic", name: "Claude", company: "Anthropic", keyPrefix: "sk-ant-",
    keyPage: "console.anthropic.com → Settings → API keys",
    signUp: "A Claude Console account is separate from a claude.ai subscription, and API use is billed there. Claude Max, Ultra and Team plans include monthly API credits once you link a Console account under Settings → Billing on claude.ai; Claude Pro does not.",
  },
  {
    id: "openai", name: "ChatGPT", company: "OpenAI", keyPrefix: "sk-",
    keyPage: "platform.openai.com → API keys",
    signUp: "An OpenAI platform account is separate from a ChatGPT subscription, and API use is billed there. ChatGPT Pro and Business plans include monthly API credits once you link an API organization under Settings → Billing in ChatGPT; ChatGPT Plus does not.",
  },
];

/** The AI agent page; `children` are further groups on the same page, such as the Find Image prompt. */
export function AiSettings({ children }: { children?: ReactNode }) {
  const [settings, setSettings] = useState<LanguageModelSettings>();
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    fetchLanguageModelSettings().then(setSettings).catch((error: Error) => setLoadError(error.message));
  }, []);

  return <section className="contacts-settings-page" aria-labelledby="ai-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group account-settings ai-settings">
        <h2 id="ai-settings-heading">AI agent</h2>
        <p>Some features use a large language model. Connect your own Claude or ChatGPT account with an API key.</p>
        {loadError && <p role="alert">{loadError}</p>}
        {settings && <AiSettingsForm settings={settings} onSettingsChange={setSettings} />}
      </section>
      {children}
    </div>
  </section>;
}

function AiSettingsForm({ settings, onSettingsChange }: { settings: LanguageModelSettings; onSettingsChange: (settings: LanguageModelSettings) => void }) {
  const [selected, setSelected] = useState<LanguageModelProvider>(settings.provider ?? "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(settings[selected].model ?? "");
  const [modelList, setModelList] = useState<{ key: string; options: LanguageModelOption[] }>({ key: "", options: [] });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const provider = providers.find((candidate) => candidate.id === selected)!;
  const account = settings[selected];
  const active = settings.provider === selected;

  // The list belongs to one provider and saved key, so a new key or provider never shows a stale list.
  const modelListKey = account.configured ? `${selected}:${account.keyHint}` : "";
  const models = modelList.key === modelListKey ? modelList.options : [];

  useEffect(() => {
    if (!modelListKey) return;
    let current = true;
    fetchLanguageModels(selected).then((options) => { if (current) setModelList({ key: modelListKey, options }); })
      .catch((error: Error) => { if (current) setMessage({ text: error.message, error: true }); });
    return () => { current = false; };
  }, [selected, modelListKey]);

  function chooseProvider(id: LanguageModelProvider) {
    setSelected(id);
    setApiKey("");
    setModel(settings[id].model ?? "");
    setMessage(undefined);
  }

  async function save(changes: { apiKey?: string; model?: string }, success: string) {
    setBusy(true);
    setMessage(undefined);
    try {
      const saved = await saveLanguageModelSettings({ provider: selected, [selected]: changes });
      onSettingsChange(saved);
      setModel(saved[selected].model ?? "");
      setApiKey("");
      setMessage({ text: success });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const changes: { apiKey?: string; model?: string } = { model };
    if (apiKey.trim()) changes.apiKey = apiKey;
    save(changes, `Saved. Better Contacts will use ${provider.name}.`);
  }

  return <>
    <fieldset className="ai-provider-choice">
      <legend>Provider</legend>
      {providers.map((option) => <label key={option.id} className="ai-provider-option">
        <input type="radio" name="ai-provider" value={option.id} checked={selected === option.id} onChange={() => chooseProvider(option.id)} />
        <span><strong>{option.name}</strong> <span className="ai-provider-company">{option.company}</span></span>
        {settings.provider === option.id && <span className="ai-provider-badge">In use</span>}
      </label>)}
    </fieldset>

    <form className="ai-account-form" onSubmit={submit}>
      <p className="ai-key-status">
        {account.configured ? <>API key saved, ending {account.keyHint}.</> : <>No {provider.name} API key saved yet.</>}
      </p>
      <label className="ai-field">
        <span>{account.configured ? "Replace API key" : "API key"}</span>
        <input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={`${provider.keyPrefix}…`}
          autoComplete="off" spellCheck={false} />
      </label>
      <label className="ai-field">
        <span>Model</span>
        <input value={model} onChange={(event) => setModel(event.target.value)} list="ai-model-options"
          placeholder={account.configured ? "Choose a model" : "Save a key to list models"} autoComplete="off" spellCheck={false} />
        <datalist id="ai-model-options">
          {models.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </datalist>
      </label>
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "ai-message ai-message-error" : "ai-message"}>{message.text}</p>}
      <div className="account-actions">
        <button type="submit" disabled={busy || (!apiKey.trim() && !account.configured)}>{active || !account.configured ? "Save" : `Save and use ${provider.name}`}</button>
        {account.configured && <button type="button" disabled={busy} onClick={() => save({ apiKey: "" }, "API key removed.")}>Remove key</button>}
      </div>
      <p className="account-note">Create a key at {provider.keyPage}. {provider.signUp} The key is kept only on this computer, readable by your user account alone, and is sent only to {provider.company}.</p>
    </form>

    {settings.provider && settings[settings.provider].configured && settings[settings.provider].model
      && <ConversationTest key={`${settings.provider}:${settings[settings.provider].model}`} providerName={providers.find((option) => option.id === settings.provider)!.name} />}
  </>;
}

function ConversationTest({ providerName }: { providerName: string }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string>();
  const [model, setModel] = useState<string>();
  const request = useRef<AbortController>(undefined);

  useEffect(() => () => request.current?.abort(), []);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || waiting) return;
    const conversation: ChatTurn[] = [...turns, { role: "user", content: text }];
    setTurns(conversation);
    setDraft("");
    setError(undefined);
    setWaiting(true);
    request.current = new AbortController();
    try {
      const reply = await chatWithLanguageModel(conversation, undefined, request.current.signal);
      setModel(reply.model);
      setTurns([...conversation, { role: "assistant", content: reply.truncated ? `${reply.text}\n\n[The reply was cut off at its length limit.]` : reply.text }]);
    } catch (caught) {
      if ((caught as Error).name === "AbortError") return;
      setError((caught as Error).message);
      // Put the unanswered message back so it can be sent again.
      setTurns(turns);
      setDraft(text);
    } finally {
      setWaiting(false);
    }
  }

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  return <section className="ai-conversation" aria-labelledby="ai-conversation-heading">
    <h3 id="ai-conversation-heading">Try a conversation</h3>
    <p className="account-note">Check that {providerName} answers. Messages here are sent to {providerName} and are not saved.{model && <> Answering: {model}.</>}</p>
    {turns.length > 0 && <ol className="ai-transcript" aria-live="polite">
      {turns.map((turn, index) => <li key={index} className={`ai-turn ai-turn-${turn.role}`}>
        <span className="ai-turn-speaker">{turn.role === "user" ? "You" : providerName}</span>
        <p>{turn.content}</p>
      </li>)}
      {waiting && <li className="ai-turn ai-turn-assistant ai-turn-waiting"><span className="ai-turn-speaker">{providerName}</span><p>Thinking…</p></li>}
    </ol>}
    {error && <p role="alert" className="ai-message ai-message-error">{error}</p>}
    <form className="ai-compose" onSubmit={send}>
      <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={sendOnEnter} rows={2}
        placeholder={`Message ${providerName}`} aria-label={`Message ${providerName}`} disabled={waiting} />
      <div className="account-actions">
        <button type="submit" disabled={waiting || !draft.trim()}>Send</button>
        {turns.length > 0 && <button type="button" disabled={waiting} onClick={() => { setTurns([]); setError(undefined); }}>Clear</button>}
      </div>
    </form>
  </section>;
}
